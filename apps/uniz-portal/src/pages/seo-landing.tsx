import { useLocation, Link } from "react-router-dom";
import { SEO } from "../components/SEO";
import { Button } from "@/components/Button";
import { PublicFooter, PublicHeader } from "@/components/public/PublicFrame";

type PageCopy = { title: string; subtitle: string };

const PAGE_COPY: Record<string, PageCopy> = {
  "/student-project-management": {
    title: "Campus records in one portal",
    subtitle:
      "uniZ is the RGUKT Ongole portal for results, attendance, and semester registration.",
  },
  "/college-team-collaboration": {
    title: "Faculty and campus offices",
    subtitle:
      "Faculty record attendance and grades. Campus offices manage registration, notices, and student records.",
  },
  "/academic-task-tracker": {
    title: "Attendance, results, and registration",
    subtitle:
      "Students sign in to view attendance, semester results, and registration windows.",
  },
  "/blog": {
    title: "About the campus portal",
    subtitle:
      "uniZ is the exam-cell, attendance, and campus admin platform for RGUKT Ongole.",
  },
  "/blog/best-tools-for-student-collaboration-in-india": {
    title: "Student sign-in",
    subtitle: "Sign in with your university ID or college email.",
  },
  "/blog/how-to-manage-college-team-projects-online": {
    title: "Semester registration",
    subtitle: "Register for subjects when the registration window is open.",
  },
  "/blog/notion-alternative-for-engineering-students": {
    title: "What uniZ is for",
    subtitle:
      "uniZ holds campus academic records for RGUKT Ongole.",
  },
  "/blog/academic-productivity-system-guide": {
    title: "Using the portal",
    subtitle:
      "After sign-in, open Results, Attendance, or Registration from the student portal.",
  },
};

const DEFAULT_COPY: PageCopy = {
  title: "RGUKT Ongole campus portal",
  subtitle:
    "Sign in to uniZ for academics, attendance, semester registration, and campus updates.",
};

export default function SEOLanding() {
  const { pathname } = useLocation();
  const pageData = PAGE_COPY[pathname] || DEFAULT_COPY;

  return (
    <div className="min-h-screen bg-bg text-text">
      <SEO title={`${pageData.title} | uniZ`} description={pageData.subtitle} />
      <PublicHeader signInTo="/signin" />

      <main className="mx-auto w-full max-w-[65ch] px-4 py-10 min-[821px]:px-0 min-[821px]:py-16">
        <h1 className="font-serif text-[26px] font-normal leading-[34px] tracking-[-0.01em] text-head min-[821px]:text-[32px] min-[821px]:leading-10">
          {pageData.title}
        </h1>
        <p className="mt-4 text-[17px] leading-[27px] text-text-2">{pageData.subtitle}</p>

        <div className="mt-8">
          <Button size="hero" asChild>
            <Link to="/signin">Sign in</Link>
          </Button>
        </div>

        <div className="mt-12 space-y-8 text-[16px] leading-[26px]">
          <section>
            <h2 className="font-serif text-[24px] font-normal leading-8 tracking-[-0.01em] text-head">
              Overview
            </h2>
            <p className="mt-3 text-text">
              uniZ is the campus portal for RGUKT Ongole. Students use it for
              results, attendance, and semester registration. Faculty and staff
              use the same portal for the records they are allowed to manage.
            </p>
          </section>

          <section>
            <h2 className="font-serif text-[24px] font-normal leading-8 tracking-[-0.01em] text-head">
              What you can do
            </h2>
            <table className="mt-4 w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border-strong text-small font-semibold text-text-2">
                  <th className="py-3 pr-4 font-semibold">Area</th>
                  <th className="py-3 pr-4 font-semibold">Who uses it</th>
                  <th className="py-3 font-semibold">On uniZ</th>
                </tr>
              </thead>
              <tbody className="text-dense">
                <tr className="border-b border-border">
                  <td className="py-4 pr-4">Results and attendance</td>
                  <td className="py-4 pr-4 text-text-2">Students and faculty</td>
                  <td className="py-4">View or record by subject</td>
                </tr>
                <tr className="border-b border-border">
                  <td className="py-4 pr-4">Semester registration</td>
                  <td className="py-4 pr-4 text-text-2">Students and the exam cell</td>
                  <td className="py-4">Open during the registration window</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <h2 className="font-serif text-[24px] font-normal leading-8 tracking-[-0.01em] text-head">
              Related pages
            </h2>
            <p className="mt-3 text-text">
              Start at the{" "}
              <Link to="/" className="text-link underline-offset-[1px] hover:underline">
                portal home
              </Link>
              , or read the{" "}
              <Link to="/privacy" className="text-link underline-offset-[1px] hover:underline">
                privacy policy
              </Link>
              .
            </p>
            <ul className="mt-6 space-y-3 text-dense">
              <li>
                <Link to="/student/signin" className="text-link underline-offset-[1px] hover:underline">
                  Student sign in
                </Link>
              </li>
              <li>
                <Link to="/admin/signin" className="text-link underline-offset-[1px] hover:underline">
                  Faculty and admin sign in
                </Link>
              </li>
              <li>
                <Link to="/developers" className="text-link underline-offset-[1px] hover:underline">
                  Developers
                </Link>
              </li>
            </ul>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
