//! Small date helpers, so adapters need no date-time dependency.

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parses `YYYY-MM-DD` plus `HH:MM:SS[.ffffff]` in a fixed UTC offset to Unix ms.
pub fn local_to_ms(date: &str, time: &str, offset_hours: i64) -> Option<i64> {
    let n = |s: &str, r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    if date.len() != 10 || date.as_bytes()[4] != b'-' || date.as_bytes()[7] != b'-' {
        return None;
    }
    let (y, m, d) = (n(date, 0..4)?, n(date, 5..7)?, n(date, 8..10)?);
    if time.len() < 8 || time.as_bytes()[2] != b':' || time.as_bytes()[5] != b':' {
        return None;
    }
    let (hh, mm, ss) = (n(time, 0..2)?, n(time, 3..5)?, n(time, 6..8)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    let millis = match time.get(8..) {
        Some(frac) if frac.starts_with('.') => {
            let digits: String = frac[1..].chars().take(3).collect();
            format!("{digits:0<3}").parse::<i64>().ok()?
        }
        Some("") | None => 0,
        Some(_) => return None,
    };
    let secs = ((days_from_civil(y, m, d) * 24 + hh - offset_hours) * 60 + mm) * 60 + ss;
    Some(secs * 1_000 + millis)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_local_times() {
        assert_eq!(local_to_ms("1970-01-01", "00:00:00", 0), Some(0));
        assert_eq!(
            local_to_ms("2000-03-01", "00:00:00", 0),
            Some(951_868_800_000)
        );
        // Taipei is UTC+8.
        assert_eq!(local_to_ms("1970-01-01", "08:00:00.5", 8), Some(500));
        assert_eq!(local_to_ms("1970-01-01", "08:00:00.123456", 8), Some(123));
        assert_eq!(local_to_ms("2026-13-01", "00:00:00", 0), None);
        assert_eq!(local_to_ms("2026-12-01", "00:00", 0), None);
    }
}
