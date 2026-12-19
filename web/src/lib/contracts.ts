export type Membership = { id: string; name: string; role: 'member' | 'organizer' };
export type Session = {
  person: { member: string; tenant: string | null; name: string; email: string; zone: string };
  tenants: Membership[];
  active?: Membership;
  access: string | null;
};
export type Habit = {
  id: string;
  name: string;
  zone: string;
  minutes: number;
  schedules: { version: number; effective_date: string; days: number[]; preferred_time: string }[];
};
export type ActivityLog = {
  id: string;
  habit: string;
  source: 'manual' | 'wearable';
  minutes: number;
  occurred_at: string;
  habit_date: string;
};
export type Occurrence = {
  date: string;
  status: 'pending' | 'completed' | 'missed' | 'unscheduled';
  scheduleVersion?: number;
};
export type Snapshot = { habits: Habit[]; logs: ActivityLog[]; today: Record<string, Occurrence> };
export type Counts = { scheduled: number; completed: number };
export type Dashboard = {
  version: number;
  updatedAt: string;
  activityIds: string[];
  habits: {
    id: string;
    name: string;
    streak: number;
    totalDays: number;
    recent: (Occurrence & { done: boolean })[];
  }[];
  challenges: { id: string; name: string; days: number }[];
};
export type Challenge = {
  id: string;
  name: string;
  visibility: 'private' | 'public';
  starts: string;
  ends: string;
  minutes: number;
  invite: string | null;
  joined_at: string | null;
  cohort?: { participants: number; completedParticipants: number; completionDays: number };
};
export type Partner = {
  connection: { provider_account: string; habit: string; last_sync: string | null } | null;
  enabled: boolean;
};
export type Recommendation = {
  id: string;
  habit: string;
  name: string;
  version: number;
  kind: 'timing' | 'frequency';
  proposal: { preferredTime?: string; days?: number[] };
  evidence: { morning?: Counts; evening?: Counts; weeks?: Counts[] };
};
