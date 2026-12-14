// The shapes the API sends. The current frontend uses these names, so they stay as they are.
// (userId means the employee. It is renamed in the frontend refactor.)

export type AttendanceStatus = "present" | "late" | "absent";
export type SubStatus = AttendanceStatus | "unmarked";
export type CardStatus = AttendanceStatus | "unmarked" | "substituted";

// A person as shown inside other objects (a card, a list).
export interface Person {
  id: number;
  fullName: string;
  role: string; // the code of the role with the highest hierarchy level
  subject?: string;
}

// The signed-in person with everything the rules need.
export interface AuthUser extends Person {
  roleName: string;
  homeStage?: string; // the first stage of the person, for the current screens
  stages: string[];
  stageIds: number[];
  permissions: string[];
  authorityLevel: number; // the highest hierarchy level among their roles
}

export interface Duty {
  id: number; // the assignment id
  userId: number; // the employee
  stage: string;
  type: string; // duty type code
  place: string;
  day: number; // 0 = Sunday ... 6 = Saturday
  start: string;
  end: string;
}

// A duty with the stage id, for the backend only.
export interface DutyRow extends Duty {
  stageId: number;
}

export interface DutyTypeInfo {
  code: string;
  name: string;
  colour: string;
  weight: number;
}

export interface NewDuty {
  stage: string;
  type: string;
  place: string;
  day: number;
  start: string;
  end: string;
  userId: number;
}

export interface Substitution {
  id: number;
  dutyId: number;
  date: string;
  substituteId: number;
  reason: string;
  status: SubStatus;
}

export interface Card {
  duty: Duty;
  person: Person;
  status: CardStatus;
  emergency: boolean; // true when a substitution was requested for this duty and nobody covers it yet
  substitution?: { id: number; person: Person; status: SubStatus };
}

export interface EmergencyReport {
  id: number;
  userId: number;
  date: string;
  message: string;
  status: "open" | "handled";
}

export interface NeedRow {
  report: EmergencyReport;
  person: Person;
  duty: Duty;
}

export interface Candidate {
  person: Person;
  count: number;
}

export interface SubRow {
  substitution: Substitution;
  duty: Duty;
  original: Person;
  substitute: Person;
}

export interface SubstituteDuty {
  substitution: Substitution;
  duty: Duty;
}

export type HistoryKind = "own" | "excused" | "substitute";

export interface AttendanceRow {
  id: string;
  date: string;
  status: AttendanceStatus | "excused";
  kind: HistoryKind;
  duty: Duty;
}

export interface SubstitutionSummary {
  covered: number;
  excused: number;
}

export interface SubstitutionRequest {
  id: number;
  dutyId: number;
  date: string;
  reason: string;
  status: "open" | "covered";
  createdAt: string;
  duty: Duty;
  substituteName: string | null;
}

export interface StatsRow {
  person: Person;
  present: number;
  late: number;
  absent: number;
  marked: number;
  rate: number;
  hours: number;
  covered: number;
  excused: number;
}

// One line behind the statistics: a marked duty, or a substitution.
export interface StatRecord {
  id: string;
  date: string;
  kind: "own" | "substitute";
  status: SubStatus;
  personId: number;
  personName: string;
  subject: string | null;
  excusedId: number | null;
  excusedName: string | null;
  excusedSubject: string | null;
  stage: string;
  type: string;
  place: string;
  day: number;
  start: string;
  end: string;
  hours: number;
  byName: string | null;
}

export interface Coverage {
  expected: number;
  recorded: number;
  lastSync?: string | null;
}

export interface NormalDuties {
  default: number;
  perUser: Record<number, number>;
}

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  fromName: string | null;
}

export interface AuditEntry {
  id: number;
  createdAt: string;
  actorId: number | null;
  actorName: string;
  actorRole: string | null;
  action: string;
  summary: string;
  details: string | null;
  outcome: "ok" | "denied" | "error";
}

export interface SystemLogEntry {
  id: number;
  createdAt: string;
  level: "info" | "warn" | "error";
  source: string;
  method: string | null;
  path: string | null;
  status: number | null;
  durationMs: number | null;
  userId: number | null;
  userName: string | null;
  message: string;
  details: string | null;
}

export interface LeaveCheckDuty {
  dutyId: number;
  type: string;
  place: string;
  stage: string;
  start: string;
  end: string;
  state: "none" | "requested" | "covered";
  substitute: string | null;
}

export interface LeaveCheck {
  allowed: boolean;
  need: "requested" | "covered";
  teacher: string;
  date: string;
  duties: LeaveCheckDuty[];
}

// Roles and permissions (for the admin)
export interface PermissionInfo {
  code: string;
  name: string;
  module: string;
  scope: string;
}

export interface RoleInfo {
  id: number;
  code: string;
  name: string;
  description: string;
  hierarchyLevel: number;
  isSystem: boolean;
  permissions: string[];
  employees: number;
}
