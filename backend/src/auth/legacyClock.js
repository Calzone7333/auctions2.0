/**
 * "Now" in the other application's clock. It stores lock_time, plan_expiry_date, created_at and updated_at as Java
 * LocalDateTime.now(), i.e. its server's local time (no time zone is configured there). legacyTimeZone 'SYSTEM' uses
 * MySQL NOW(); a fixed offset such as '+05:30' converts UTC. Returns [sqlFragment, params].
 */
export const legacyNow = (tz) => (tz === 'SYSTEM' ? ['NOW(6)', []] : ["CONVERT_TZ(UTC_TIMESTAMP(6), '+00:00', ?)", [tz]]);
