import type { Request, Response, NextFunction } from 'express';

export type AdminPermission =
  | 'dashboard:read'
  | 'students:read'
  | 'students:write'
  | 'courses:read'
  | 'courses:write'
  | 'payments:read'
  | 'payments:decide'
  | 'coupons:write'
  | 'communities:write'
  | 'announcements:write'
  | 'support:write'
  | 'settings:write'
  | 'metrics:read'
  | 'media:read'
  | 'media:write';

const ALL_PERMISSIONS: readonly AdminPermission[] = [
  'dashboard:read',
  'students:read',
  'students:write',
  'courses:read',
  'courses:write',
  'payments:read',
  'payments:decide',
  'coupons:write',
  'communities:write',
  'announcements:write',
  'support:write',
  'settings:write',
  'metrics:read',
  'media:read',
  'media:write',
];

const ROLE_PERMISSION_MAP: Record<string, readonly AdminPermission[]> = {
  'super admin': ALL_PERMISSIONS,
  admin: ALL_PERMISSIONS,
  owner: ALL_PERMISSIONS,
  'content manager': [
    'dashboard:read',
    'courses:read',
    'courses:write',
    'communities:write',
    'announcements:write',
    'students:read',
    'media:read',
    'media:write',
  ],
  'finance viewer': [
    'dashboard:read',
    'payments:read',
    'students:read',
    'courses:read',
    'metrics:read',
    'media:read',
  ],
  'finance manager': [
    'dashboard:read',
    'payments:read',
    'payments:decide',
    'coupons:write',
    'students:read',
    'courses:read',
    'metrics:read',
    'media:read',
  ],
  'support agent': [
    'dashboard:read',
    'students:read',
    'support:write',
    'payments:read',
    'courses:read',
    'announcements:write',
    'media:read',
    'media:write',
  ],
};

export function resolveRolePermissions(roleName?: string): ReadonlySet<AdminPermission> {
  const normalized = (roleName || 'Super Admin').trim().toLowerCase();
  const list = ROLE_PERMISSION_MAP[normalized] || [];
  return new Set(list);
}

export function hasPermission(roleName: string | undefined, permission: AdminPermission): boolean {
  return resolveRolePermissions(roleName).has(permission);
}

export function inferAdminPermission(method: string, path: string): AdminPermission {
  const m = method.toUpperCase();
  const isRead = m === 'GET' || m === 'HEAD';
  if (path.startsWith('/metrics') || path.startsWith('/system')) return 'metrics:read';
  if (path.startsWith('/media')) return isRead ? 'media:read' : 'media:write';
  if (path.startsWith('/dashboard') || path.startsWith('/analytics')) return 'dashboard:read';
  if (path.startsWith('/payments')) return isRead ? 'payments:read' : 'payments:decide';
  if (path.startsWith('/coupons')) return isRead ? 'payments:read' : 'coupons:write';
  if (path.startsWith('/students')) return isRead ? 'students:read' : 'students:write';
  if (
    path.startsWith('/courses') ||
    path.startsWith('/subjects') ||
    path.startsWith('/chapters') ||
    path.startsWith('/mcq-sets') ||
    path.startsWith('/questions') ||
    path.startsWith('/curriculum') ||
    path.startsWith('/exams')
  ) {
    return isRead ? 'courses:read' : 'courses:write';
  }
  if (path.startsWith('/communities') || path.startsWith('/scheduled-posts')) {
    return isRead ? 'courses:read' : 'communities:write';
  }
  if (path.startsWith('/announcements') || path.startsWith('/notifications')) {
    return isRead ? 'dashboard:read' : 'announcements:write';
  }
  if (path.startsWith('/support')) return isRead ? 'students:read' : 'support:write';
  if (
    path.startsWith('/settings') ||
    path.startsWith('/telegram') ||
    path.startsWith('/database') ||
    path.startsWith('/profile')
  ) {
    return 'settings:write';
  }
  return isRead ? 'dashboard:read' : 'settings:write';
}

export function requirePermission(permission: AdminPermission) {
  return (req: Request, res: Response, next: NextFunction) => {
    const roleName = (req as Request & { adminRole?: string }).adminRole || 'Super Admin';
    if (!hasPermission(roleName, permission)) {
      res.status(403).json({
        error: `Insufficient permissions. Required: ${permission}.`,
      });
      return;
    }
    next();
  };
}
