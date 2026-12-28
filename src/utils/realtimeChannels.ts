export type RealtimeChannel =
  | 'dashboard'
  | 'categories'
  | 'teachers'
  | 'students'
  | 'courses'
  | 'live_classes'
  | 'exams'
  | 'payments'
  | 'communities'
  | 'announcements'
  | 'notifications'
  | 'settings';

export type RealtimeChannelSignals = Record<RealtimeChannel, number>;

export const ALL_REALTIME_CHANNELS: RealtimeChannel[] = [
  'dashboard',
  'categories',
  'teachers',
  'students',
  'courses',
  'live_classes',
  'exams',
  'payments',
  'communities',
  'announcements',
  'notifications',
  'settings',
];

export function createInitialRealtimeSignals(): RealtimeChannelSignals {
  return {
    dashboard: 0,
    categories: 0,
    teachers: 0,
    students: 0,
    courses: 0,
    live_classes: 0,
    exams: 0,
    payments: 0,
    communities: 0,
    announcements: 0,
    notifications: 0,
    settings: 0,
  };
}

export function mapRealtimeEventToChannels(event: string): RealtimeChannel[] {
  switch (event) {
    case 'student:updated':
    case 'students:updated':
      return ['dashboard', 'students', 'communities', 'announcements'];
    case 'course:updated':
    case 'curriculum:updated':
      return ['dashboard', 'courses', 'students', 'exams', 'communities', 'announcements'];
    case 'exam:state':
    case 'exam:session_update':
    case 'exam:announcement':
      return ['dashboard', 'exams', 'students'];
    case 'practice:leaderboard_updated':
      return ['dashboard', 'courses', 'students'];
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
    case 'category:updated':
      return ['categories', 'courses', 'dashboard'];
    case 'teacher:updated':
      return ['teachers', 'courses', 'live_classes', 'dashboard'];
    case 'live_class:updated':
    case 'live_class:chat':
    case 'live_class:attendance':
    case 'live_class:poll':
    case 'recording:updated':
    case 'material:updated':
      return ['live_classes', 'courses', 'students', 'dashboard'];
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
