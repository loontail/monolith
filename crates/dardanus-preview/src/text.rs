//! Small text helpers: names made visible, numbers and dates as a sheet shows them.

/// Control, bidirectional and other invisible characters as `\u{…}`, so a name cannot pretend
/// to be another one.
pub fn visible(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        let hidden = c.is_control()
            || matches!(c, '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}' | '\u{061C}');
        if hidden {
            out.push_str(&format!("\\u{{{:x}}}", c as u32));
        } else {
            out.push(c);
        }
    }
    out
}

/// A number without trailing noise: integers as such, very large and very small ones in
/// scientific notation, at most 15 significant digits (what spreadsheets keep).
pub fn number(v: f64) -> String {
    if !v.is_finite() {
        return if v.is_nan() { "NaN".to_string() } else { format!("{}∞", if v < 0.0 { "-" } else { "" }) };
    }
    if v == 0.0 {
        return "0".to_string();
    }
    let a = v.abs();
    if a.fract() == 0.0 && a < 1e15 {
        return format!("{v:.0}");
    }
    if !(1e-5..1e15).contains(&a) {
        return trim_exponent(&format!("{v:.14e}"));
    }
    let digits = 14 - a.log10().floor() as i32;
    let s = format!("{v:.*}", digits.clamp(0, 20) as usize);
    if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s }
}

fn trim_exponent(s: &str) -> String {
    match s.split_once('e') {
        Some((m, e)) => format!("{}E{e}", m.trim_end_matches('0').trim_end_matches('.')),
        None => s.to_string(),
    }
}

/// `YYYY-MM-DD` of a day number (0 is 1970-01-01).
pub fn civil(day: i64) -> Option<(i64, u32, u32)> {
    if !(-20_000_000..=20_000_000).contains(&day) {
        return None;
    }
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    Some((yoe + era * 400 + i64::from(m <= 2), m as u32, d as u32))
}

/// A timestamp in units of `1/per_second` seconds since 1970, as UTC.
pub fn timestamp(v: i64, per_second: i64) -> Option<String> {
    let secs = v.div_euclid(per_second);
    let frac = v.rem_euclid(per_second);
    let (y, m, d) = civil(secs.div_euclid(86_400))?;
    let t = secs.rem_euclid(86_400);
    let mut out = format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}", t / 3600, t / 60 % 60, t % 60);
    if frac != 0 {
        let width = per_second.ilog10() as usize;
        let f = format!("{frac:0width$}");
        out.push('.');
        out.push_str(f.trim_end_matches('0'));
    }
    Some(out)
}

/// A spreadsheet's serial date (days since 1899-12-30, or 1904-01-01) as text.
pub fn serial_date(v: f64, is_1904: bool) -> Option<String> {
    if !(0.0..=3_000_000.0).contains(&v) {
        return None;
    }
    // Milliseconds, rounded, so 0.999… of a second does not show.
    let ms = (v * 86_400_000.0).round() as i64;
    let (day, in_day) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let clock = format!("{:02}:{:02}:{:02}", in_day / 3_600_000, in_day / 60_000 % 60, in_day / 1000 % 60);
    if day == 0 && !is_1904 {
        return Some(clock);
    }
    // 1900 was no leap year, but the serial numbers pretend it was: days before 1900-03-01
    // are one off.
    let offset = if is_1904 {
        24_107
    } else if day < 60 {
        25_568
    } else {
        25_569
    };
    let (y, m, d) = civil(day - offset)?;
    let date = format!("{y:04}-{m:02}-{d:02}");
    Some(if in_day == 0 { date } else { format!("{date} {clock}") })
}

/// A duration in days as `[h]:mm:ss`.
pub fn duration(v: f64) -> String {
    let s = (v * 86_400.0).round();
    let (sign, s) = if s < 0.0 { ("-", -s) } else { ("", s) };
    let s = if s > 1e15 { 0 } else { s as i64 };
    format!("{sign}{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}

/// A spreadsheet column's letters (0 is A).
pub fn column_name(mut n: usize) -> String {
    let mut out = Vec::new();
    loop {
        out.push(b'A' + (n % 26) as u8);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn numbers() {
        assert_eq!(number(1.0), "1");
        assert_eq!(number(-0.1), "-0.1");
        assert_eq!(number(0.1 + 0.2), "0.3");
        assert_eq!(number(1234.5678), "1234.5678");
        assert_eq!(number(1e300), "1E300");
        assert_eq!(number(1.5e-9), "1.5E-9");
        assert_eq!(number(123_456_789_012_345.0), "123456789012345");
        assert_eq!(number(f64::NAN), "NaN");
        assert_eq!(number(-0.0), "0");
    }

    #[test]
    fn dates() {
        assert_eq!(civil(0), Some((1970, 1, 1)));
        assert_eq!(civil(crate::zip::days(2024, 2, 29)), Some((2024, 2, 29)));
        assert_eq!(civil(i64::MAX), None);
        assert_eq!(serial_date(45_352.0, false).unwrap(), "2024-03-01");
        assert_eq!(serial_date(45_352.5, false).unwrap(), "2024-03-01 12:00:00");
        assert_eq!(serial_date(0.75, false).unwrap(), "18:00:00");
        assert_eq!(serial_date(1.0, false).unwrap(), "1900-01-01");
        assert_eq!(serial_date(61.0, false).unwrap(), "1900-03-01");
        assert_eq!(serial_date(0.0, true).unwrap(), "1904-01-01");
        assert_eq!(serial_date(f64::INFINITY, false), None);
        assert_eq!(timestamp(1_700_000_000_123, 1000).unwrap(), "2023-11-14 22:13:20.123");
        assert_eq!(timestamp(-1, 1).unwrap(), "1969-12-31 23:59:59");
        assert_eq!(duration(1.5), "36:00:00");
    }

    #[test]
    fn columns() {
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
        assert_eq!(column_name(16_383), "XFD");
    }

    #[test]
    fn invisible_characters_show() {
        assert_eq!(visible("a\u{202E}b\u{0}c\u{200B}é"), "a\\u{202e}b\\u{0}c\\u{200b}é");
    }
}
