-- More betting markets. A market only shows on a match if the data source supplies odds for it.
INSERT INTO market_settings (market_key, label, enabled, sort_order) VALUES
  ('ht_1x2',         'First half result',            true, 60),
  ('ht_over_under',  'First half goals over/under',  true, 70),
  ('corners_ou',     'Total corners over/under',     true, 80),
  ('cards_ou',       'Total cards over/under',       true, 90),
  ('odd_even',       'Total goals odd/even',         true, 100)
ON CONFLICT (market_key) DO NOTHING;
