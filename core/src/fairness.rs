//! Trato justo: lo que un jugador puede hacer contra cada amenaza, medido con el núcleo real.
//!
//! Los porcentajes son decisión de diseño de este juego; el porqué está en docs/adr/0008.

use crate::arena::Arena;
use crate::enemy::{self, Enemy};
use crate::math::{cos, sin, v3, V3};
use crate::player::{Input, EYE_HEIGHT};
use crate::protocol::*;
use crate::sim::{Game, FIXED_DT, FLAG_AUTO_RELOAD, MODE_MISSION, MODE_OVERFLOW};

/// Suelo abierto y sin oleadas: solo el jugador y el enemigo que ponga cada prueba.
fn open_ground(seed: u32) -> Game {
    let mut g = Game::new(seed);
    assert!(g.start(MODE_MISSION, 0, seed, FLAG_AUTO_RELOAD));
    g.arena = Arena::new();
    g.arena
        .load(&[-400.0, -1.0, -400.0, 400.0, 0.0, 400.0, 1.0]);
    g.waves.queue_head = g.waves.queue_len;
    g.waves.running = false;
    g.waves.finished = true;
    g.player.pos = V3::ZERO;
    g
}

/// Entrada que mueve al jugador en una dirección del mundo (con yaw 0, la derecha es +x y el frente -z).
fn go(dir: V3, run: bool) -> Input {
    let d = dir.flat().norm_or(V3::ZERO);
    Input {
        move_x: d.x,
        move_z: -d.z,
        run,
        ..Input::default()
    }
}

fn side_to_side(tick: u32) -> f32 {
    if (tick / 72).is_multiple_of(2) {
        1.0
    } else {
        -1.0
    }
}

fn events_of(g: &Game, kind: f32, after: f32) -> usize {
    (0..MAX_EVENTS)
        .map(|i| EVENT_BASE + i * EVENT_STRIDE)
        .filter(|&at| g.snapshot[at + EV_TYPE] == kind && g.snapshot[at + EV_SEQ] > after)
        .count()
}

#[derive(Clone, Copy)]
enum Stance {
    Still,
    Toward,
    Walk,
    Run,
}

/// Fracción de balas del centinela que dan, con el jugador siempre a `dist` metros.
fn sentinel_hit_rate(dist: f32, stance: Stance) -> f32 {
    let (mut shots, mut misses, mut damage) = (0usize, 0usize, 0.0f32);
    for seed in 1..=4u32 {
        let mut g = open_ground(seed * 7919);
        let post = v3(0.0, 0.0, -dist);
        g.enemies[0] = Enemy::spawn(post, enemy::KIND_SENTINEL, 0.0, 0);
        g.enemies[0].state = enemy::ST_CHASE;
        for t in 0..(60 * 60) {
            let out = (g.player.pos - post).flat().norm_or(v3(0.0, 0.0, 1.0));
            let across = v3(-out.z, 0.0, out.x) * side_to_side(t);
            let before = g.event_seq as f32;
            g.player.hp = g.player.hp_max;
            g.step(match stance {
                Stance::Still => Input::default(),
                Stance::Toward => go(-out, true),
                Stance::Walk => go(across, false),
                Stance::Run => go(across, true),
            });
            shots += events_of(&g, ev::ENEMY_SHOT, before);
            misses += events_of(&g, ev::ENEMY_MISS, before);
            g.enemies[0].pos = post;
            let out = (g.player.pos - post).flat().norm_or(v3(0.0, 0.0, 1.0));
            g.player.pos = post + out * dist;
        }
        damage += g.damage_taken;
    }
    let hits = (damage / enemy::SENTINEL.damage).round() as usize;
    assert!(shots > 100, "too few shots to judge: {shots}");
    assert_eq!(
        hits + misses,
        shots,
        "every shot either hits or reports where it went"
    );
    hits as f32 / shots as f32
}

#[test]
fn crossing_the_line_of_fire_beats_the_sentinel_at_every_range() {
    for dist in [5.0, 11.0, 18.0] {
        let walk = sentinel_hit_rate(dist, Stance::Walk);
        let run = sentinel_hit_rate(dist, Stance::Run);
        assert!(
            (0.45..=0.80).contains(&walk),
            "walking across at {dist} m: {walk:.2}"
        );
        assert!(
            (0.25..=0.55).contains(&run),
            "running across at {dist} m: {run:.2}"
        );
        assert!(run < walk, "running must beat walking at {dist} m");
    }
}

#[test]
fn standing_still_or_rushing_the_sentinel_does_not() {
    for dist in [5.0, 11.0, 18.0] {
        let still = sentinel_hit_rate(dist, Stance::Still);
        let toward = sentinel_hit_rate(dist, Stance::Toward);
        assert!(still > 0.9, "standing still at {dist} m: {still:.2}");
        assert!(toward > 0.9, "running at it from {dist} m: {toward:.2}");
    }
}

/// Qué hace el jugador frente a la embestida. `Dodge` parte quieto y se corre de lado al reaccionar.
#[derive(Clone, Copy)]
enum Answer {
    Still,
    KeepStrafing,
    Dodge { after: f32, run: bool },
}

/// Fracción de embestidas que dan. Su FSM no usa azar: cada corrida cambia ángulo, distancia, lado y fase.
fn dash_hit_rate(answer: Answer) -> f32 {
    let (mut dashes, mut hits) = (0u32, 0u32);
    for run in 0..24u32 {
        let mut g = open_ground(run + 1);
        let angle = run as f32 * 0.2618;
        let ring = 2.6 + (run % 5) as f32 * 0.9;
        let start = v3(cos(angle) * ring, 0.0, sin(angle) * ring);
        g.enemies[0] = Enemy::spawn(start, enemy::KIND_INTERCEPTOR, 0.0, 0);
        g.enemies[0].state = enemy::ST_FLANK;
        g.enemies[0].avoid_dir = if run.is_multiple_of(2) { 1.0 } else { -1.0 };
        let flip = if run.is_multiple_of(3) { -1.0 } else { 1.0 };
        let (mut since, mut line) = (f32::MAX, V3::ZERO);
        for t in 0..(30 * 60) {
            let e = g.enemies[0];
            let strafe = go(v3(side_to_side(t + run * 37), 0.0, 0.0), false);
            let input = match answer {
                Answer::Still => Input::default(),
                Answer::KeepStrafing => strafe,
                Answer::Dodge { after, run } if since >= after && since < 1.0 => {
                    go(v3(-line.z, 0.0, line.x) * flip, run)
                }
                Answer::Dodge { .. } => Input::default(),
            };
            let before = (g.damage_taken, g.event_seq as f32);
            g.player.hp = g.player.hp_max;
            g.step(input);
            since += FIXED_DT;
            if events_of(&g, ev::ENEMY_WINDUP, before.1) > 0 {
                dashes += 1;
                since = 0.0;
                line = (g.player.pos - e.pos).flat().norm_or(v3(1.0, 0.0, 0.0));
            }
            hits += u32::from(g.damage_taken > before.0);
        }
    }
    assert!(dashes > 100, "too few dashes to judge: {dashes}");
    hits as f32 / dashes as f32
}

#[test]
fn the_dash_can_be_dodged_after_its_warning() {
    // De la reacción más rápida posible a 0.40 s: el promedio ante un sonido (0.28 s) o una luz (0.33 s) cabe holgado.
    for after in [0.15, 0.25, 0.33, 0.40] {
        let run = dash_hit_rate(Answer::Dodge { after, run: true });
        let walk = dash_hit_rate(Answer::Dodge { after, run: false });
        assert!(
            run < 0.15,
            "running aside {after} s after the warning: hit {run:.2}"
        );
        assert!(
            walk < 0.35,
            "walking aside {after} s after the warning: hit {walk:.2}"
        );
    }
}

#[test]
fn ignoring_the_dash_still_costs_health() {
    let still = dash_hit_rate(Answer::Still);
    let strafing = dash_hit_rate(Answer::KeepStrafing);
    assert!(still > 0.9, "standing still: {still:.2}");
    assert!(strafing > 0.5, "strafing without reacting: {strafing:.2}");
}

/// Muestrea el cuerpo en tres alturas y a lo ancho, sin usar la regla del núcleo que elige el punto.
fn any_part_shows(g: &Game, eye: V3, e: &Enemy) -> bool {
    let body = enemy::def(e.kind);
    let toward = (e.pos - eye).flat().norm_or(V3::ZERO);
    let side = v3(-toward.z, 0.0, toward.x) * body.radius;
    [0.1, 0.5, 1.0].iter().any(|&up| {
        [-1.0, 0.0, 1.0].iter().any(|&across| {
            let point = e.pos + side * across + v3(0.0, body.height * up, 0.0);
            !g.arena.blocked(eye, point)
        })
    })
}

/// Puntos por los que entró cada enemigo y cuántos se veían desde los ojos del jugador al aparecer.
fn spawn_log(map: u8, roam: bool) -> (Vec<(f32, f32)>, usize) {
    let (mut points, mut seen) = (Vec::new(), 0);
    let mut g = Game::new(3);
    assert!(g.start(MODE_OVERFLOW, map, 77, FLAG_AUTO_RELOAD));
    let (mut spawned, mut goal) = (g.waves.spawned, 0usize);
    for t in 0..(180 * 60u32) {
        g.player.hp = g.player.hp_max;
        if t.is_multiple_of(60) {
            if let Some(e) = g
                .enemies
                .iter_mut()
                .find(|e| e.state != enemy::ST_SPAWN && e.is_alive())
            {
                e.hurt(f32::MAX);
            }
        }
        let n = g.nodes[goal % MAX_NODES];
        let to = (v3(n.x, 0.0, n.z) - g.player.pos).flat();
        if to.len_xz() < 2.2 || t % 900 == 899 {
            goal += 1;
        }
        g.step(if roam { go(to, true) } else { Input::default() });
        if g.waves.spawned == spawned {
            continue;
        }
        spawned = g.waves.spawned;
        let fresh = |e: &&Enemy| e.is_alive() && e.state == enemy::ST_SPAWN && e.state_time == 0.0;
        let e = g.enemies.iter().find(fresh).expect("a fresh enemy");
        points.push((e.anchor.x, e.anchor.z));
        let eye = g.player.pos + v3(0.0, EYE_HEIGHT, 0.0);
        seen += usize::from(any_part_shows(&g, eye, e));
        assert!(
            e.pos.dist_xz(g.player.pos) >= 8.5,
            "map {map}: spawned on top of the player"
        );
    }
    (points, seen)
}

#[test]
fn enemies_come_from_several_places_and_never_twice_in_a_row() {
    for map in 0..crate::maps::MAP_COUNT {
        for roam in [false, true] {
            let (points, _) = spawn_log(map, roam);
            let mut distinct = points.clone();
            distinct.sort_by(|a, b| a.partial_cmp(b).unwrap());
            distinct.dedup();
            assert!(
                distinct.len() >= 3,
                "map {map} roam {roam}: only {distinct:?}"
            );
            let repeats = points.windows(2).filter(|w| w[0] == w[1]).count();
            assert!(
                repeats * 20 <= points.len(),
                "map {map} roam {roam}: {repeats} repeats in {}",
                points.len()
            );
        }
    }
}

#[test]
fn enemies_do_not_appear_in_plain_sight() {
    for map in 0..crate::maps::MAP_COUNT {
        for roam in [false, true] {
            let (points, seen) = spawn_log(map, roam);
            assert!(
                seen * 50 <= points.len(),
                "map {map} roam {roam}: {seen} of {} appeared in view",
                points.len()
            );
        }
    }
}

/// Los escenarios 0 a 5 de `replay.rs` nunca ven disparar a un centinela. Este sí, y vitest compara el mismo
/// número contra el wasm (tests/unit/enemy-fire.test.ts).
#[test]
fn the_sentinel_drill_shoots_hits_misses_and_is_pinned() {
    let (mut shots, mut misses, mut seen) = (0usize, 0usize, 0.0f32);
    let end = crate::replay::run_scenario(6, 4000, |g| {
        shots += events_of(g, ev::ENEMY_SHOT, seen);
        misses += events_of(g, ev::ENEMY_MISS, seen);
        seen = g.event_seq as f32;
    });
    assert!(shots > 60, "only {shots} shots");
    assert!(
        misses > 10 && end.damage_taken > 0.0,
        "{misses} misses of {shots}"
    );
    assert_eq!(crate::replay::hash_snapshot(&end), SENTINEL_DRILL_HASH);
}

const SENTINEL_DRILL_HASH: u64 = 8278978469710358511;
