export type AccessAction = 'enable' | 'unlock' | 'disable';
export type StudioAccess = {
  isolated: boolean;
  session?: string;
  expiresAt?: string;
};
export type Project = {
  id: string;
  name: string;
  enabled: boolean;
  hasToken: boolean;
  revision: string;
};
export type ProjectUpdate = Pick<Project, 'name' | 'enabled' | 'revision'>;
export type IssuedProject = Project & { token: string };
