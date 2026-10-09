// The only user shape that ever leaves the API. Never select passwordHash/lockout fields into a response.
export const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  hiredAt: true,
  phone: true,
  bio: true,
  skills: true,
  createdAt: true,
} as const;
