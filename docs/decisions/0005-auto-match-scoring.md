# ADR 0005: Auto-match scoring and recurrence collisions

Status: accepted

Score = 0.5 x amount closeness + 0.3 x date proximity + 0.2 x text similarity. Amount closeness is 1 for exact, falls off linearly to the tolerance, 0 beyond; estimates widen tolerance to at least 25%. Date proximity is 1 on the due date and falls linearly to 0 just outside `match_window_days`. Text similarity is Jaccard overlap of normalized tokens. Score >= 0.85 with `auto_match` links automatically (`matched_by='auto'`, `needs_review=true`); 0.5 to 0.85 is a suggestion only.

Recurrence note: a weekend shift can move two neighbouring dates onto the same day (for example a daily rule shifted to the next business day). Generation keeps the first and drops any date that is not strictly after the previous one, so due dates are always strictly increasing (property-tested).
