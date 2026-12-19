CREATE TABLE activity.missed (
  tenant text NOT NULL,
  member text NOT NULL,
  habit text NOT NULL,
  habit_date date NOT NULL,
  schedule_version int NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant,member,habit,habit_date),
  FOREIGN KEY (tenant,member,habit,schedule_version) REFERENCES activity.schedules
);
