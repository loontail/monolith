//! Streaming scanner for the terminal sequences S1 cares about: OSC (title, 7501,
//! 52, 8, 9, 133, ...), BEL, DEC 2026 synchronized output, DSR cursor queries and
//! other CSI modes. It works across chunk boundaries.

use std::collections::BTreeMap;

#[derive(Default)]
enum State {
    #[default]
    Ground,
    Esc,
    Csi(Vec<u8>),
    Osc(Vec<u8>),
    OscEsc(Vec<u8>),
    Dcs,
    DcsEsc,
}

#[derive(Default)]
pub struct Scanner {
    state: State,
    pub bytes: u64,
    pub bel: u64,
    pub osc: BTreeMap<String, u64>,
    pub osc_samples: Vec<String>,
    pub csi_modes: BTreeMap<String, u64>,
    pub dsr_cursor_queries: u64,
    pub da1_queries: u64,
    pub dcs: u64,
}

pub enum Event {
    CursorQuery,
    Da1,
    /// Other CSI queries: DECRQM (`?Ps$p`), kitty keyboard (`?u`), XTVERSION (`>q`), DA2 (`>c`).
    CsiQuery(String, u8),
    Osc(Vec<u8>),
}

impl Scanner {
    pub fn feed(&mut self, data: &[u8]) -> Vec<Event> {
        let mut events = Vec::new();
        self.bytes += data.len() as u64;
        for &b in data {
            let state = std::mem::take(&mut self.state);
            self.state = match state {
                State::Ground => match b {
                    0x1b => State::Esc,
                    0x07 => {
                        self.bel += 1;
                        State::Ground
                    }
                    _ => State::Ground,
                },
                State::Esc => match b {
                    b'[' => State::Csi(Vec::new()),
                    b']' => State::Osc(Vec::new()),
                    b'P' => State::Dcs,
                    0x1b => State::Esc,
                    _ => State::Ground,
                },
                State::Csi(mut p) => {
                    if (0x40..=0x7e).contains(&b) {
                        self.on_csi(&p, b, &mut events);
                        State::Ground
                    } else if p.len() < 64 {
                        p.push(b);
                        State::Csi(p)
                    } else {
                        State::Ground
                    }
                }
                State::Osc(mut p) => match b {
                    0x07 => {
                        self.on_osc(&p, &mut events);
                        State::Ground
                    }
                    0x1b => State::OscEsc(p),
                    _ => {
                        if p.len() < 4096 {
                            p.push(b);
                        }
                        State::Osc(p)
                    }
                },
                State::OscEsc(p) => {
                    if b == b'\\' {
                        self.on_osc(&p, &mut events);
                    }
                    State::Ground
                }
                State::Dcs => {
                    if b == 0x1b {
                        State::DcsEsc
                    } else {
                        State::Dcs
                    }
                }
                State::DcsEsc => {
                    if b == b'\\' {
                        self.dcs += 1;
                        State::Ground
                    } else {
                        State::Dcs
                    }
                }
            };
        }
        events
    }

    fn on_csi(&mut self, params: &[u8], fin: u8, events: &mut Vec<Event>) {
        let p = String::from_utf8_lossy(params);
        match (p.as_ref(), fin) {
            ("6", b'n') => {
                self.dsr_cursor_queries += 1;
                events.push(Event::CursorQuery);
            }
            ("" | "0", b'c') => {
                self.da1_queries += 1;
                events.push(Event::Da1);
            }
            (m, b'h' | b'l') if m.starts_with('?') => {
                *self.csi_modes.entry(format!("{m}{}", fin as char)).or_default() += 1;
            }
            (m, b'p') if m.ends_with('$') => {
                *self.csi_modes.entry(format!("query {m}p")).or_default() += 1;
                events.push(Event::CsiQuery(m.to_string(), fin));
            }
            ("?", b'u') | (">", b'q') | (">" | ">0", b'c') => {
                *self.csi_modes.entry(format!("query {p}{}", fin as char)).or_default() += 1;
                events.push(Event::CsiQuery(p.to_string(), fin));
            }
            _ => {}
        }
    }

    fn on_osc(&mut self, payload: &[u8], events: &mut Vec<Event>) {
        let text = String::from_utf8_lossy(payload);
        let num = text.split(';').next().unwrap_or("").to_string();
        *self.osc.entry(num.clone()).or_default() += 1;
        if self.osc_samples.len() < 40 {
            let mut sample: String = text.chars().take(120).collect();
            sample = sample.replace('\x1b', "\\e");
            self.osc_samples.push(sample);
        }
        events.push(Event::Osc(payload.to_vec()));
    }

    pub fn report(&self) -> String {
        let mut s = String::new();
        s.push_str(&format!("bytes={} bel={} dsr_6n={} da1={} dcs={}\n", self.bytes, self.bel, self.dsr_cursor_queries, self.da1_queries, self.dcs));
        s.push_str(&format!("osc={:?}\n", self.osc));
        s.push_str(&format!("csi_modes={:?}\n", self.csi_modes));
        for o in &self.osc_samples {
            s.push_str(&format!("  osc: {o}\n"));
        }
        s
    }
}
