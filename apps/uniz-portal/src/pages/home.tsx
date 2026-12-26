import { memo, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarCheck, ClipboardCheck, GraduationCap } from "lucide-react";
import { useIsAuth } from "../hooks/is_authenticated";
import { SEO } from "../components/SEO";
import { HOME_SEO, homePageSchema } from "../lib/seo";
import { UNIZ_CAMPUS_LABEL } from "../constants/branding";
import { prefetchTurnstile } from "../utils/prefetchTurnstile";
import { Button } from "@/components/Button";
import { Tile } from "@/components/ui/tile";
import { Reveal } from "@/components/public/Reveal";
import { StudentCount } from "@/components/public/StudentCount";
import {
  PublicFooter,
  PublicHeader,
} from "@/components/public/PublicFrame";

const SERVICES = [
  {
    icon: GraduationCap,
    label: "Results",
    line: "Semester results and subjects.",
    path: "/student/gradehub",
  },
  {
    icon: CalendarCheck,
    label: "Attendance",
    line: "Attendance for each subject.",
    path: "/student/attendance",
  },
  {
    icon: ClipboardCheck,
    label: "Registration",
    line: "Semester registration and deadlines.",
    path: "/student/registration",
  },
];

const STEPS = [
  {
    title: "Enter your university ID",
    line: "Your college email works too.",
  },
  {
    title: "Enter your password",
    line: "Or use a passkey if you have added one.",
  },
  {
    title: "Open your home screen",
    line: "Attendance, grades and deadlines are there first.",
  },
];

const sectionHeadingClass =
  "font-serif text-h2 font-normal tracking-[-0.01em] text-head";

/** Decorative picture of the signed-in home, with made-up figures. */
function PortalPreview() {
  return (
    <figure className="mx-auto w-full max-w-[560px]">
      <div
        aria-hidden
        className="rounded-xl border border-border bg-surface p-4 shadow-lg min-[640px]:p-6"
      >
        <div className="grid grid-cols-2 gap-3">
          {[
            ["Attendance", "82.4%"],
            ["CGPA", "8.64"],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-panel p-4">
              <p className="text-small text-text-2">{label}</p>
              <p className="mt-1 text-h2 font-semibold tabular-nums text-head">
                {value}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-3 rounded-lg bg-navy-900 p-4 text-white">
          <p className="text-dense font-semibold">Registration is open</p>
          <p className="mt-1 text-small text-navy-300">
            Choose your subjects before the deadline.
          </p>
        </div>
        <ul className="mt-3 divide-y divide-border">
          {[
            ["Operating Systems", "9.0"],
            ["Database Management Systems", "10.0"],
            ["Computer Networks", "8.0"],
          ].map(([subject, grade]) => (
            <li
              key={subject}
              className="flex justify-between gap-3 py-3 text-dense text-head"
            >
              <span className="min-w-0 truncate">{subject}</span>
              <span className="font-semibold tabular-nums">{grade}</span>
            </li>
          ))}
        </ul>
      </div>
      <figcaption className="mt-3 text-center text-small text-text-3">
        Example screen with sample data
      </figcaption>
    </figure>
  );
}

const Home = () => {
  useIsAuth();
  const navigate = useNavigate();

  useEffect(() => {
    prefetchTurnstile();
  }, []);

  useEffect(() => {
    let keys = "";
    const track = (e: KeyboardEvent) => {
      keys += e.key.toLowerCase();
      if (keys.endsWith("admin")) navigate("/admin/signin");
      keys = keys.slice(-10);
    };
    window.addEventListener("keydown", track);
    return () => window.removeEventListener("keydown", track);
  }, [navigate]);

  return (
    <div className="min-h-screen bg-bg font-sans text-text">
      <SEO
        title={HOME_SEO.title}
        description={HOME_SEO.description}
        canonical="https://uniz.rguktong.in/"
        schema={homePageSchema}
      />
      <PublicHeader />

      <main>
        <section className="border-b border-border bg-panel">
          <div className="mx-auto grid w-full max-w-[1232px] items-center gap-10 px-5 py-12 min-[821px]:px-10 min-[1100px]:grid-cols-2 min-[1100px]:gap-16 min-[1100px]:py-24">
            <div className="min-w-0">
              <p className="text-body font-medium text-accent">
                {UNIZ_CAMPUS_LABEL} campus platform
              </p>
              <h1 className="mt-4 max-w-[18ch] text-balance font-serif text-[34px] font-normal leading-[44px] tracking-[-0.01em] text-head min-[821px]:text-display min-[821px]:leading-[66px]">
                Your semester, on one screen
              </h1>
              <p className="mt-4 max-w-[34rem] text-[17px] leading-[27px] text-text-2 min-[821px]:text-lede min-[821px]:leading-[30px]">
                Results, attendance, semester registration and campus notices for
                RGUKT Ongole students.
              </p>
              <div className="mt-8 flex flex-col gap-3 min-[640px]:flex-row">
                <Button
                  size="hero"
                  onMouseEnter={prefetchTurnstile}
                  onFocus={prefetchTurnstile}
                  onClick={() => navigate("/student/signin")}
                >
                  Student sign in
                </Button>
                <Button
                  size="hero"
                  variant="outline"
                  onClick={() => navigate("/admin/signin")}
                >
                  Faculty and admin
                </Button>
              </div>
              <StudentCount />
            </div>
            <Reveal className="min-w-0">
              <PortalPreview />
            </Reveal>
          </div>
        </section>

        <section className="mx-auto w-full max-w-[1232px] px-5 py-16 min-[821px]:px-10 min-[821px]:py-24">
          <h2 className={sectionHeadingClass}>What you can do</h2>
          <div className="mt-8 grid grid-cols-1 gap-5 min-[821px]:grid-cols-3">
            {SERVICES.map((service, index) => (
              <Reveal key={service.path} delay={index * 0.08} className="grid">
                <Tile
                  icon={service.icon}
                  label={service.label}
                  line={service.line}
                  onClick={() => navigate(service.path)}
                />
              </Reveal>
            ))}
          </div>
        </section>

        <section className="mx-auto w-full max-w-[1232px] px-5 min-[821px]:px-10">
          <h2 className={sectionHeadingClass}>Signing in</h2>
          <ol className="mt-8 grid grid-cols-1 gap-8 min-[821px]:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="border-t border-border-strong pt-4">
                <p className="text-dense font-semibold tabular-nums text-accent">
                  Step {index + 1}
                </p>
                <p className="mt-2 text-h3 text-head">{step.title}</p>
                <p className="mt-1 text-body text-text-2">{step.line}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
};

export default memo(Home);
