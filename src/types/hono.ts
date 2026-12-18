export type UserRole = 'doctor' | 'assistant' | 'admin';

export interface AuthContext {
  doctorId: string;
  clinicId: string;
  email: string;
  role: UserRole;
  fullName: string;
}

export interface AppVariables {
  auth: AuthContext;
  requestId: string;
}
