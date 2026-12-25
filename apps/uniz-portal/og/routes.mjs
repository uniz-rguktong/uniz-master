/**
 * Open Graph map for uniz.rguktong.in.
 * Public pages get their own titles. Every other route — student, faculty,
 * admin, notification deep links — gets one generic card. The generic card
 * has no path, id, or account data in the title, description, or URL.
 */
import { normalizePath } from "../scripts/og/html.mjs";

export const SITE = "https://uniz.rguktong.in";
export const SITE_NAME = "uniZ";
const THEME = "#0b1b3a";
const IMAGE = `${SITE}/og/uniz.png`;
const ALT = "uniZ — RGUKT Ongole campus portal";

const HOME = {
  title: "uniZ — RGUKT Ongole campus portal",
  description:
    "Attendance, results, semester registration, and campus updates in one place for RGUKT Ongole students.",
};

const pages = [];

function add(path, title, description, type = "website") {
  pages.push({ path, title, description, type });
}

add("/", HOME.title, HOME.description);
add(
  "/privacy",
  "Privacy Policy — uniZ",
  "Privacy policy for the uniZ campus platform at RGUKT Ongole.",
);
add(
  "/developers",
  "Developers — uniZ",
  "Meet the RGUKT Ongole student team behind the uniZ campus platform.",
);
add(
  "/student-project-management",
  "Campus records in one portal | uniZ",
  "uniZ is the RGUKT Ongole portal for results, attendance, and semester registration.",
);
add(
  "/college-team-collaboration",
  "Faculty and campus offices | uniZ",
  "Faculty record attendance and grades. Campus offices manage registration, notices, and student records.",
);
add(
  "/academic-task-tracker",
  "Attendance, results, and registration | uniZ",
  "Students sign in to view attendance, semester results, and registration windows.",
);
add(
  "/blog",
  "About the campus portal | uniZ",
  "uniZ is the exam-cell, attendance, and campus admin platform for RGUKT Ongole.",
);

add(
  "/blog/best-tools-for-student-collaboration-in-india",
  "Student sign-in | uniZ",
  "Sign in with your university ID or college email.",
  "article",
);
add(
  "/blog/how-to-manage-college-team-projects-online",
  "Semester registration | uniZ",
  "Register for subjects when the registration window is open.",
  "article",
);
add(
  "/blog/notion-alternative-for-engineering-students",
  "What uniZ is for | uniZ",
  "uniZ holds campus academic records for RGUKT Ongole.",
  "article",
);
add(
  "/blog/academic-productivity-system-guide",
  "Using the portal | uniZ",
  "After sign-in, open Results, Attendance, or Registration from the student portal.",
  "article",
);

const SIGN_IN = ["Sign in — uniZ", "Sign in to the RGUKT Ongole campus portal."];
add("/student/signin", SIGN_IN[0], SIGN_IN[1]);
add("/login", SIGN_IN[0], SIGN_IN[1]);
add("/signin", SIGN_IN[0], SIGN_IN[1]);
add("/admin/signin", "Admin sign in — uniZ", "Sign in to uniZ administration for RGUKT Ongole.");

const EXACT = new Map(pages.map((page) => [page.path, page]));

const PRIVATE_ROOTS = ["/student", "/faculty", "/admin", "/notifications", "/studyspace", "/campushub"];

function isPrivate(path) {
  if (EXACT.has(path)) return false;
  return PRIVATE_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

function publicMeta(page) {
  const url = page.path === "/" ? `${SITE}/` : `${SITE}${page.path}`;
  return {
    title: page.title,
    description: page.description,
    image: IMAGE,
    imageAlt: ALT,
    url,
    type: page.type,
    siteName: SITE_NAME,
    themeColor: THEME,
    robots: "index, follow",
  };
}

function privateMeta() {
  return {
    title: "uniZ",
    description: "Sign in to the RGUKT Ongole campus portal.",
    image: IMAGE,
    imageAlt: ALT,
    url: `${SITE}/`,
    type: "website",
    siteName: SITE_NAME,
    themeColor: THEME,
    robots: "noindex, nofollow",
  };
}

export function resolve(input) {
  const path = normalizePath(input);
  if (EXACT.has(path)) return publicMeta(EXACT.get(path));
  if (path.startsWith("/blog/")) return publicMeta(EXACT.get("/blog"));
  if (isPrivate(path)) return privateMeta();
  return publicMeta(EXACT.get("/"));
}

export function prerenderPaths() {
  return pages.map((page) => page.path);
}

export function redirectRules() {
  const rules = [];
  // Exact public paths are static files (path.html). These rules keep a
  // trailing-slash request on that shell, and they win over the private
  // splats below so /student/signin is not rewritten to the private card.
  for (const page of pages) {
    if (page.path === "/") continue;
    rules.push({ from: page.path, to: page.path, status: 200 });
    rules.push({ from: `${page.path}/`, to: page.path, status: 200 });
  }
  rules.push({ from: "/blog/*", to: "/blog", status: 200 });
  for (const root of PRIVATE_ROOTS) {
    // /og/private/ is a directory index. A target ending in .html is
    // stripped by Pages and 308s the browser off the SPA route.
    rules.push({ from: root, to: "/og/private/", status: 200 });
    rules.push({ from: `${root}/`, to: "/og/private/", status: 200 });
    rules.push({ from: `${root}/*`, to: "/og/private/", status: 200 });
  }
  return rules;
}

export const shells = [{ file: "og/private/index.html", asPath: "/student", stripJsonLd: true }];

export const checks = [
  { path: "/" },
  { path: "/privacy" },
  { path: "/developers" },
  { path: "/student-project-management" },
  { path: "/college-team-collaboration" },
  { path: "/academic-task-tracker" },
  { path: "/blog" },
  { path: "/blog/best-tools-for-student-collaboration-in-india" },
  { path: "/blog/notion-alternative-for-engineering-students" },
  { path: "/blog/academic-productivity-system-guide" },
  { path: "/blog/how-to-manage-college-team-projects-online" },
  { path: "/blog/some-future-post" },
  { path: "/student/signin" },
  { path: "/admin/signin" },
  { path: "/login" },
  { path: "/student/attendance?id=SECRET", leak: "SECRET" },
  { path: "/student/dashboard", leak: "/student/dashboard" },
  { path: "/faculty/dashboard", leak: "/faculty/dashboard" },
  { path: "/admin/searchstudents", leak: "searchstudents" },
  { path: "/admin/campus/editor", leak: "campus/editor" },
  { path: "/notifications/abc?token=SECRET", leak: "SECRET" },
];
