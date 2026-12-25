export type RealtimeChannel =
  | 'dashboard'
  | 'students'
  | 'courses'
  | 'exams'
  | 'payments'
  | 'communities'
  | 'announcements'
  | 'notifications'
  | 'settings'
  | 'results';

export type RealtimeChannelSignals = Record<RealtimeChannel, number>;

export const ALL_REALTIME_CHANNELS: RealtimeChannel[] = [
  'dashboard',
  'students',
  'courses',
  'exams',
  'payments',
  'communities',
  'announcements',
  'notifications',
  'settings',
  'results',
];

export function createInitialRealtimeSignals(): RealtimeChannelSignals {
  return {
    dashboard: 0,
    students: 0,
    courses: 0,
    exams: 0,
    payments: 0,
    communities: 0,
    announcements: 0,
    notifications: 0,
    settings: 0,
    results: 0,
  };
}

export function mapRealtimeEventToChannels(event: string): RealtimeChannel[] {
  switch (event) {
    case 'student:updated':
    case 'students:updated':
      return ['dashboard', 'students', 'communities', 'announcements', 'results'];
    case 'course:updated':
    case 'curriculum:updated':
      return ['dashboard', 'courses', 'students', 'exams', 'communities', 'announcements'];
    case 'exam:state':
    case 'exam:session_update':
    case 'exam:announcement':
      return ['dashboard', 'exams', 'results', 'students'];
    case 'practice:leaderboard_updated':
      return ['dashboard', 'results', 'courses', 'students'];
    case 'payment:updated':
      return ['dashboard', 'payments', 'students', 'courses', 'notifications'];
    case 'community:updated':
      return ['dashboard', 'communities', 'students', 'courses'];
    case 'announcement:created':
    case 'announcement:updated':
      return ['dashboard', 'announcements', 'notifications'];
    case 'scheduled_posts:updated':
      return ['communities', 'dashboard'];
    case 'notification:updated':
      return ['notifications', 'dashboard'];
    case 'support:updated':
      return ['dashboard', 'notifications', 'students'];
    case 'settings:updated':
      return ['settings', 'dashboard', 'payments', 'courses', 'exams'];
    case 'realtime:reconnected':
    case 'sync:all':
      return [...ALL_REALTIME_CHANNELS];
    default:
      return [];
  }
}

export function bumpRealtimeChannels(
  prev: RealtimeChannelSignals,
  channels: RealtimeChannel[],
): RealtimeChannelSignals {
  if (channels.length === 0) return prev;
  const next = { ...prev };
  for (const ch of channels) {
    next[ch] = (next[ch] || 0) + 1;
  }
  return next;
}
