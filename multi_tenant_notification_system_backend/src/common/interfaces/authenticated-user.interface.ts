import { Role } from '../enums/role.enum';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  name: string;
  organisationId: string;
  role: Role;
}

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  organisationId: string;
  role: Role;
}
