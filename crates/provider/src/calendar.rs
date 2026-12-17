//! Exchange trading calendars (W04): trading sessions, time zones, US DST, and
//! official market holidays for Taiwan stocks, US equities, crypto, and OANDA instruments.
//!
//! ## Official Holiday Sources & Annual Update Process
//! - **TWSE / TPEx (Taiwan Stocks)**: <https://www.twse.com.tw/zh/trading/holiday.html>
//! - **NYSE / NASDAQ (US Equities)**: <https://www.nyse.com/markets/hours-calendars>
//! - **OANDA (FX / Metals / Crude Oil / Global Indices)**:
//!   <https://www.oanda.com/us-en/trading/hours-of-operation/>
//!
//! Each Q4, once TWSE and NYSE publish the next year's schedule, append the new
//! `(year, month, day)` entries to `TWSE_HOLIDAYS` and `US_HOLIDAYS` and bump
//! `HOLIDAY_YEARS_COVERED`. If the current year exceeds `HOLIDAY_YEARS_COVERED`,
//! [`market_session`] never panics: it falls back to weekday/weekend + DST hours
//! and sets `holiday_data_available = false`.

use crate::Market;
use serde::{Deserialize, Serialize};

/// Inclusive year range for which official exchange holiday tables are bundled.
pub const HOLIDAY_YEARS_COVERED: (i32, i32) = (2026, 2027);

/// Trading session state aligned with `docs/contracts/theme-protocol.md` (`SessionState`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarketSession {
    Pre,
    Open,
    Post,
    Closed,
}

/// Detailed calendar result for a market at a given UTC timestamp.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub session: MarketSession,
    /// `true` when official holiday data covers the queried year (always `true` for 24/7 crypto).
    pub holiday_data_available: bool,
}

/// Official TWSE / TPEx non-trading weekdays (2026–2027), including settlement-only
/// days where market trading is closed. Excludes "first/last trading day" announcements.
/// Source: https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?date=20260101&response=json
const TWSE_HOLIDAYS: &[(i32, u8, u8)] = &[
    // 2026 (18 non-trading weekdays)
    (2026, 1, 1),   // Founding Day
    (2026, 2, 12),  // Settlement-only (no trading)
    (2026, 2, 13),  // Settlement-only (no trading)
    (2026, 2, 16),  // Lunar New Year's Eve
    (2026, 2, 17),  // Lunar New Year
    (2026, 2, 18),  // Lunar New Year
    (2026, 2, 19),  // Lunar New Year
    (2026, 2, 20),  // Lunar New Year (observed)
    (2026, 2, 27),  // Peace Memorial Day (observed)
    (2026, 4, 3),   // Children's Day (observed)
    (2026, 4, 6),   // Tomb Sweeping Day (observed)
    (2026, 5, 1),   // Labor Day
    (2026, 6, 19),  // Dragon Boat Festival
    (2026, 9, 25),  // Mid-Autumn Festival
    (2026, 9, 28),  // Confucius' Birthday / Teachers' Day
    (2026, 10, 9),  // National Day (observed)
    (2026, 10, 26), // Taiwan Retrocession Day (observed)
    (2026, 12, 25), // Constitution Day
    // 2027 (19 non-trading weekdays)
    (2027, 1, 1),   // Founding Day
    (2027, 2, 2),   // Settlement-only (no trading)
    (2027, 2, 3),   // Settlement-only (no trading)
    (2027, 2, 4),   // Lunar New Year
    (2027, 2, 5),   // Lunar New Year's Eve
    (2027, 2, 8),   // Lunar New Year
    (2027, 2, 9),   // Lunar New Year (observed)
    (2027, 2, 10),  // Lunar New Year (observed)
    (2027, 3, 1),   // Peace Memorial Day (observed)
    (2027, 4, 5),   // Tomb Sweeping Day
    (2027, 4, 6),   // Children's Day (observed)
    (2027, 4, 30),  // Labor Day (observed; 2027-05-03 is a regular trading day)
    (2027, 6, 9),   // Dragon Boat Festival
    (2027, 9, 15),  // Mid-Autumn Festival
    (2027, 9, 28),  // Confucius' Birthday / Teachers' Day
    (2027, 10, 11), // National Day (observed)
    (2027, 10, 25), // Taiwan Retrocession Day
    (2027, 12, 24), // Constitution Day (observed)
    (2027, 12, 31), // 2028 Founding Day (observed)
];

/// Official NYSE / NASDAQ full-day market holidays (2026–2027).
/// Source: https://www.nyse.com/markets/hours-calendars
const US_HOLIDAYS: &[(i32, u8, u8)] = &[
    // 2026
    (2026, 1, 1),   // New Year's Day
    (2026, 1, 19),  // Martin Luther King Jr. Day
    (2026, 2, 16),  // Washington's Birthday
    (2026, 4, 3),   // Good Friday
    (2026, 5, 25),  // Memorial Day
    (2026, 6, 19),  // Juneteenth
    (2026, 7, 3),   // Independence Day (observed)
    (2026, 9, 7),   // Labor Day
    (2026, 11, 26), // Thanksgiving Day
    (2026, 12, 25), // Christmas Day
    // 2027
    (2027, 1, 1),   // New Year's Day
    (2027, 1, 18),  // Martin Luther King Jr. Day
    (2027, 2, 15),  // Washington's Birthday
    (2027, 3, 26),  // Good Friday
    (2027, 5, 31),  // Memorial Day
    (2027, 6, 18),  // Juneteenth (observed)
    (2027, 7, 5),   // Independence Day (observed)
    (2027, 9, 6),   // Labor Day
    (2027, 11, 25), // Thanksgiving Day
    (2027, 12, 24), // Christmas Day (observed)
];

/// Official NYSE / NASDAQ 13:00 ET early-close trading days (2026–2027).
/// Source: https://www.nyse.com/markets/hours-calendars
const US_EARLY_CLOSES: &[(i32, u8, u8)] = &[
    (2026, 11, 27), // Day after Thanksgiving (13:00 ET close)
    (2026, 12, 24), // Christmas Eve (13:00 ET close)
    (2027, 11, 26), // Day after Thanksgiving (13:00 ET close)
];

/// Evaluates the trading session for `market` at `unix_ms` (UTC milliseconds).
pub fn market_session(market: Market, unix_ms: i64) -> SessionInfo {
    let unix_secs = unix_ms.div_euclid(1000);
    match market {
        Market::Crypto => SessionInfo {
            session: MarketSession::Open,
            holiday_data_available: true,
        },
        Market::TwStock => taiwan_session(unix_secs),
        Market::UsStock => us_equity_session(unix_secs),
        Market::Fx | Market::PreciousMetal | Market::CrudeOil | Market::GlobalIndex => {
            oanda_session(unix_secs)
        }
    }
}

/// Returns `true` when a market is closed and silence from its feed is expected
/// (so the wallpaper stays calm and the hub does not flag it as disconnected).
pub fn is_market_closed(market: Market, unix_ms: i64) -> bool {
    market_session(market, unix_ms).session == MarketSession::Closed
}

fn taiwan_session(unix_secs: i64) -> SessionInfo {
    // Asia/Taipei is fixed UTC+8 with no DST.
    let local = DateTime::from_unix_secs(unix_secs + 8 * 3600);
    let covered = is_year_covered(local.year);
    if local.is_weekend() || (covered && is_holiday(TWSE_HOLIDAYS, local)) {
        return SessionInfo {
            session: MarketSession::Closed,
            holiday_data_available: covered,
        };
    }
    let mins = local.minutes_since_midnight();
    let session = match mins {
        510..540 => MarketSession::Pre,  // 08:30–09:00 TST
        540..810 => MarketSession::Open, // 09:00–13:30 TST
        810..870 => MarketSession::Post, // 13:30–14:30 TST (after-hours fixed price)
        _ => MarketSession::Closed,
    };
    SessionInfo {
        session,
        holiday_data_available: covered,
    }
}

fn us_equity_session(unix_secs: i64) -> SessionInfo {
    let offset = us_eastern_offset_secs(unix_secs);
    let local = DateTime::from_unix_secs(unix_secs + offset);
    let covered = is_year_covered(local.year);
    if local.is_weekend() || (covered && is_holiday(US_HOLIDAYS, local)) {
        return SessionInfo {
            session: MarketSession::Closed,
            holiday_data_available: covered,
        };
    }
    let mins = local.minutes_since_midnight();
    let early_close = covered && is_holiday(US_EARLY_CLOSES, local);
    let close_min = if early_close { 780 } else { 960 }; // 13:00 ET vs 16:00 ET
    let post_end_min = if early_close { 1020 } else { 1200 }; // 17:00 ET vs 20:00 ET
    let session = if (240..570).contains(&mins) {
        MarketSession::Pre // 04:00–09:30 ET
    } else if (570..close_min).contains(&mins) {
        MarketSession::Open // 09:30–16:00 ET (or 13:00 ET on early-close days)
    } else if (close_min..post_end_min).contains(&mins) {
        MarketSession::Post // 16:00–20:00 ET (or 13:00–17:00 ET on early-close days)
    } else {
        MarketSession::Closed
    };
    SessionInfo {
        session,
        holiday_data_available: covered,
    }
}

fn oanda_session(unix_secs: i64) -> SessionInfo {
    // OANDA FX/metals/oil/index instruments trade Sunday 17:00 ET -> Friday 17:00 ET,
    // observing New Year's Day (Jan 1) and Christmas Day (Dec 25).
    let offset = us_eastern_offset_secs(unix_secs);
    let local = DateTime::from_unix_secs(unix_secs + offset);
    let covered = is_year_covered(local.year);
    if (local.month == 1 && local.day == 1) || (local.month == 12 && local.day == 25) {
        return SessionInfo {
            session: MarketSession::Closed,
            holiday_data_available: covered,
        };
    }
    let mins = local.minutes_since_midnight();
    let open = match local.weekday {
        0 => mins >= 17 * 60, // Sunday >= 17:00 ET
        1..=4 => true,        // Monday–Thursday 24h
        5 => mins < 17 * 60,  // Friday < 17:00 ET
        _ => false,           // Saturday closed
    };
    SessionInfo {
        session: if open {
            MarketSession::Open
        } else {
            MarketSession::Closed
        },
        holiday_data_available: covered,
    }
}

fn is_year_covered(year: i32) -> bool {
    year >= HOLIDAY_YEARS_COVERED.0 && year <= HOLIDAY_YEARS_COVERED.1
}

fn is_holiday(table: &[(i32, u8, u8)], dt: DateTime) -> bool {
    table
        .iter()
        .any(|&(y, m, d)| y == dt.year && m == dt.month && d == dt.day)
}

/// Computes `America/New_York` UTC offset in seconds (-5h EST or -4h EDT) using
/// the US Energy Policy Act 2005 rule: DST starts 2nd Sunday of March at 02:00 EST
/// (07:00 UTC) and ends 1st Sunday of November at 02:00 EDT (06:00 UTC).
fn us_eastern_offset_secs(unix_secs: i64) -> i64 {
    let utc = DateTime::from_unix_secs(unix_secs);
    let dst_start_day = nth_weekday_of_month(utc.year, 3, 0, 2); // 2nd Sunday in March
    let dst_end_day = nth_weekday_of_month(utc.year, 11, 0, 1); // 1st Sunday in November
    let dst_start_utc = days_from_civil(utc.year, 3, dst_start_day) * 86_400 + 7 * 3600;
    let dst_end_utc = days_from_civil(utc.year, 11, dst_end_day) * 86_400 + 6 * 3600;
    if unix_secs >= dst_start_utc && unix_secs < dst_end_utc {
        -4 * 3600
    } else {
        -5 * 3600
    }
}

/// Returns the 1-based day of month for the `nth` (1-based) occurrence of `target_weekday`
/// (0 = Sunday .. 6 = Saturday) in `(year, month)`.
fn nth_weekday_of_month(year: i32, month: u8, target_weekday: u8, nth: u8) -> u8 {
    let first_days = days_from_civil(year, month, 1);
    let first_wd = weekday_from_days(first_days);
    let delta = (target_weekday + 7 - first_wd) % 7;
    1 + delta + (nth - 1) * 7
}

#[derive(Debug, Clone, Copy)]
struct DateTime {
    year: i32,
    month: u8,
    day: u8,
    /// 0 = Sunday .. 6 = Saturday
    weekday: u8,
    hour: u8,
    minute: u8,
}

impl DateTime {
    fn from_unix_secs(secs: i64) -> Self {
        let days = secs.div_euclid(86_400);
        let rem = secs.rem_euclid(86_400);
        let (year, month, day) = civil_from_days(days);
        let hour = (rem / 3600) as u8;
        let minute = ((rem % 3600) / 60) as u8;
        Self {
            year,
            month,
            day,
            weekday: weekday_from_days(days),
            hour,
            minute,
        }
    }

    fn is_weekend(self) -> bool {
        self.weekday == 0 || self.weekday == 6
    }

    fn minutes_since_midnight(self) -> u16 {
        u16::from(self.hour) * 60 + u16::from(self.minute)
    }
}

/// 1970-01-01 was Thursday (4). Returns 0 = Sunday .. 6 = Saturday.
fn weekday_from_days(days: i64) -> u8 {
    (days + 4).rem_euclid(7) as u8
}

/// Howard Hinnant's civil-from-days algorithm (days since 1970-01-01).
fn civil_from_days(z: i64) -> (i32, u8, u8) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);
    (year as i32, m as u8, d as u8)
}

/// Howard Hinnant's days-from-civil algorithm (days since 1970-01-01).
fn days_from_civil(year: i32, month: u8, day: u8) -> i64 {
    let y = i64::from(year) - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = i64::from(month);
    let d = i64::from(day);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc_ms(year: i32, month: u8, day: u8, hour: u8, minute: u8) -> i64 {
        let secs = days_from_civil(year, month, day) * 86_400
            + i64::from(hour) * 3600
            + i64::from(minute) * 60;
        secs * 1000
    }

    #[test]
    fn crypto_is_open_24_7_including_weekends_and_holidays() {
        assert_eq!(
            market_session(Market::Crypto, utc_ms(2026, 12, 25, 3, 0)).session,
            MarketSession::Open
        );
        assert!(!is_market_closed(
            Market::Crypto,
            utc_ms(2026, 7, 4, 23, 59)
        ));
    }

    #[test]
    fn taiwan_stock_sessions_and_official_holidays() {
        // 2026-06-16 (Tue) 08:45 TST = 00:45 UTC -> Pre
        assert_eq!(
            market_session(Market::TwStock, utc_ms(2026, 6, 16, 0, 45)).session,
            MarketSession::Pre
        );
        // 2026-06-16 (Tue) 10:00 TST = 02:00 UTC -> Open
        assert_eq!(
            market_session(Market::TwStock, utc_ms(2026, 6, 16, 2, 0)).session,
            MarketSession::Open
        );
        // 2026-06-16 (Tue) 14:00 TST = 06:00 UTC -> Post
        assert_eq!(
            market_session(Market::TwStock, utc_ms(2026, 6, 16, 6, 0)).session,
            MarketSession::Post
        );
        // 2026-06-19 (Fri) Dragon Boat Festival 10:00 TST -> Closed
        assert!(is_market_closed(Market::TwStock, utc_ms(2026, 6, 19, 2, 0)));
        // 2026-06-20 (Sat) -> Closed
        assert!(is_market_closed(Market::TwStock, utc_ms(2026, 6, 20, 2, 0)));
    }

    #[test]
    fn us_equities_respect_est_edt_dst_transitions_and_holidays() {
        // Winter EST (UTC-5): 2026-01-20 (Tue) 14:30 UTC = 09:30 EST -> Open
        assert_eq!(
            market_session(Market::UsStock, utc_ms(2026, 1, 20, 14, 30)).session,
            MarketSession::Open
        );
        assert_eq!(
            market_session(Market::UsStock, utc_ms(2026, 1, 20, 14, 29)).session,
            MarketSession::Pre
        );

        // Summer EDT (UTC-4): 2026-03-09 (Mon, day after DST spring-forward)
        // 13:30 UTC = 09:30 EDT -> Open
        assert_eq!(
            market_session(Market::UsStock, utc_ms(2026, 3, 9, 13, 30)).session,
            MarketSession::Open
        );
        assert_eq!(
            market_session(Market::UsStock, utc_ms(2026, 3, 9, 20, 0)).session,
            MarketSession::Post
        );

        // 2026-07-03 (Fri, Independence Day observed) -> Closed
        assert!(is_market_closed(Market::UsStock, utc_ms(2026, 7, 3, 15, 0)));
    }

    #[test]
    fn twse_2026_2027_holidays_and_announced_trading_days_match_official_schedule() {
        // Every listed TWSE holiday must be Closed at 10:00 TST (02:00 UTC)
        for &(y, m, d) in TWSE_HOLIDAYS {
            assert!(
                is_market_closed(Market::TwStock, utc_ms(y, m, d, 2, 0)),
                "TWSE {y}-{m:02}-{d:02} should be Closed"
            );
        }
        // Key official trading days (first/last trading days + 2027-05-03) must be Open
        for &(y, m, d) in &[
            (2026, 1, 2),
            (2026, 2, 11),
            (2026, 2, 23),
            (2027, 1, 4),
            (2027, 2, 1),
            (2027, 2, 11),
            (2027, 5, 3),
        ] {
            assert_eq!(
                market_session(Market::TwStock, utc_ms(y, m, d, 2, 0)).session,
                MarketSession::Open,
                "TWSE {y}-{m:02}-{d:02} should be Open"
            );
        }
        // Explicitly verify previously missing days including 2026-12-25
        for &(y, m, d) in &[
            (2026, 2, 12),
            (2026, 2, 13),
            (2026, 9, 28),
            (2026, 10, 26),
            (2026, 12, 25),
            (2027, 2, 2),
            (2027, 2, 3),
            (2027, 2, 4),
            (2027, 4, 6),
            (2027, 4, 30),
            (2027, 9, 28),
            (2027, 10, 25),
            (2027, 12, 24),
            (2027, 12, 31),
        ] {
            assert!(
                is_market_closed(Market::TwStock, utc_ms(y, m, d, 2, 0)),
                "TWSE {y}-{m:02}-{d:02} should be Closed"
            );
        }
    }

    #[test]
    fn us_2026_2027_holidays_and_early_closes_match_nyse_schedule() {
        for &(y, m, d) in US_HOLIDAYS {
            assert!(
                is_market_closed(Market::UsStock, utc_ms(y, m, d, 15, 0)),
                "NYSE {y}-{m:02}-{d:02} should be Closed"
            );
        }
        // All 3 early-close days fall in EST (UTC-5): 12:59 EST = 17:59 UTC (Open),
        // 13:00 EST = 18:00 UTC (Post), 17:00 EST = 22:00 UTC (Closed).
        for &(y, m, d) in &[(2026, 11, 27), (2026, 12, 24), (2027, 11, 26)] {
            assert_eq!(
                market_session(Market::UsStock, utc_ms(y, m, d, 17, 59)).session,
                MarketSession::Open,
                "NYSE {y}-{m:02}-{d:02} 12:59 EST should be Open"
            );
            assert_eq!(
                market_session(Market::UsStock, utc_ms(y, m, d, 18, 0)).session,
                MarketSession::Post,
                "NYSE {y}-{m:02}-{d:02} 13:00 EST should be Post (early close)"
            );
            assert_eq!(
                market_session(Market::UsStock, utc_ms(y, m, d, 22, 0)).session,
                MarketSession::Closed,
                "NYSE {y}-{m:02}-{d:02} 17:00 EST should be Closed"
            );
        }
    }

    #[test]
    fn oanda_fx_metals_and_oil_follow_sunday_to_friday_5pm_et() {
        // 2026-06-14 (Sun, EDT UTC-4): 20:59 UTC = 16:59 EDT -> Closed; 21:00 UTC = 17:00 EDT -> Open
        assert!(is_market_closed(Market::Fx, utc_ms(2026, 6, 14, 20, 59)));
        assert_eq!(
            market_session(Market::Fx, utc_ms(2026, 6, 14, 21, 0)).session,
            MarketSession::Open
        );
        // Friday 16:59 EDT (20:59 UTC) -> Open; 17:00 EDT (21:00 UTC) -> Closed
        assert_eq!(
            market_session(Market::CrudeOil, utc_ms(2026, 6, 19, 20, 59)).session,
            MarketSession::Open
        );
        assert!(is_market_closed(
            Market::PreciousMetal,
            utc_ms(2026, 6, 19, 21, 0)
        ));
        // Christmas Day closed
        assert!(is_market_closed(Market::Fx, utc_ms(2026, 12, 25, 15, 0)));
    }

    #[test]
    fn future_year_beyond_holiday_table_never_panics_and_flags_missing_holidays() {
        // 2035-06-12 (Tue) 10:00 TST = 02:00 UTC -> Open, holiday_data_available = false
        let info = market_session(Market::TwStock, utc_ms(2035, 6, 12, 2, 0));
        assert_eq!(info.session, MarketSession::Open);
        assert!(!info.holiday_data_available);

        // 2035-06-16 (Sat) -> still Closed on weekend
        let sat = market_session(Market::UsStock, utc_ms(2035, 6, 16, 15, 0));
        assert_eq!(sat.session, MarketSession::Closed);
        assert!(!sat.holiday_data_available);
    }
}
