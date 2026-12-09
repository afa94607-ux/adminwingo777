CREATE TABLE IF NOT EXISTS game_period_sequences (
  mode varchar(8) PRIMARY KEY,
  starting_period_id varchar(32) NOT NULL,
  current_period_id varchar(32) NOT NULL,
  next_period_id varchar(32) NOT NULL,
  duration_seconds integer NOT NULL,
  cutoff_seconds integer NOT NULL,
  current_round_id integer,
  updated_by_user_id integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
