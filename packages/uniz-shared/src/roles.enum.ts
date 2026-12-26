export enum UserRole {
  STUDENT = "student",

  TEACHER = "teacher",
  FACULTY = "faculty",
  HOD = "hod",

  // Canonical highest-privilege role. Only webadmin@rguktong.ac.in may hold it.
  WEBADMIN = "webadmin",
  DEAN = "dean",
  DIRECTOR = "director",
  COE = "coe",
  AO = "ao",

  // Can upload and edit grades and attendance, and import completed
  // semesters. No student, staff, or registration management.
  RESULTS_EDITOR = "results_editor",

  SWO = "swo",
  WARDEN_MALE = "warden_male",
  WARDEN_FEMALE = "warden_female",
  CARETAKER_MALE = "caretaker_male",
  CARETAKER_FEMALE = "caretaker_female",

  SECURITY = "security",
  LIBRARIAN = "librarian",

  DSW = "dsw",
  WARDEN = "warden",
  CARETAKER = "caretaker",
}

export const ADMIN_ROLES: string[] = [
  UserRole.WEBADMIN,
  UserRole.DEAN,
  UserRole.DIRECTOR,
  UserRole.COE,
  UserRole.AO,
  UserRole.RESULTS_EDITOR,
  UserRole.SWO,
  UserRole.HOD,
  UserRole.FACULTY,
  UserRole.TEACHER,
  UserRole.SECURITY,
  UserRole.LIBRARIAN,
  UserRole.WARDEN_MALE,
  UserRole.WARDEN_FEMALE,
  UserRole.CARETAKER_MALE,
  UserRole.CARETAKER_FEMALE,
  UserRole.DSW,
  UserRole.WARDEN,
  UserRole.CARETAKER,
  "admin",
];
