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
  CampusIllustration,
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
        <section className="bg-navy-900 px-5 pb-8 pt-8 text-left min-[821px]:text-center min-[821px]:px-10 min-[821px]:pb-24 min-[821px]:pt-10">
          <p className="text-body text-navy-300">
            {UNIZ_CAMPUS_LABEL} campus platform
          </p>
          <h1 className="mt-2 max-w-[32ch] text-balance font-serif text-h2 font-normal min-[821px]:mx-auto min-[821px]:mt-3 tracking-[-0.01em] text-white min-[821px]:text-page min-[821px]:leading-[40px]">
            Campus tools for RGUKT Ongole students
          </h1>
          <p className="mt-3 max-w-[40rem] text-body min-[821px]:mx-auto text-navy-300">
            Academics, attendance, semester registration, and campus updates in
            one place.
          </p>
          <Button
            size="hero"
            className="mt-5 w-full bg-white text-navy-900 hover:bg-navy-100 hover:text-navy-900 focus-visible:outline-white active:bg-navy-100 active:text-navy-900 min-[821px]:w-auto"
            onMouseEnter={prefetchTurnstile}
            onFocus={prefetchTurnstile}
            onClick={() => navigate("/student/signin")}
          >
            Get started
          </Button>
          <StudentCount />
        </section>

        <Reveal className="mx-auto -mt-14 hidden w-full min-[821px]:block max-w-[1232px] px-5 min-[821px]:-mt-20 min-[821px]:px-10">
          <div className="mx-auto aspect-[13/12] w-full max-w-[280px] overflow-hidden rounded-lg border border-border bg-tint shadow-md">
            <CampusIllustration />
          </div>
        </Reveal>

        <section className="mx-auto w-full max-w-[1232px] px-5 pt-8 min-[821px]:px-10 min-[821px]:pt-10">
          <h2 className="text-h3 text-head">
            Services
          </h2>
          <p className="mt-1 text-dense text-text-2">
            Sign in with your university ID or college email.
          </p>
          <div className="mt-4 grid grid-cols-1 overflow-hidden rounded-lg border border-border max-[820px]:divide-y max-[820px]:divide-border min-[821px]:grid-cols-3 min-[821px]:gap-3 min-[821px]:overflow-visible min-[821px]:border-0">
            {SERVICES.map((service, index) => (
              <Reveal key={service.path} delay={index * 0.08} className="grid">
                <Tile
                  className="grid min-h-0 grid-cols-[auto_1fr] content-start gap-x-3 p-4 min-[821px]:min-h-0 [&>p]:col-start-2 [&>p]:m-0 [&>span]:hidden [&>svg]:row-span-2 max-[820px]:rounded-none max-[820px]:border-0 max-[820px]:shadow-none"
                  icon={service.icon}
                  label={service.label}
                  line={service.line}
                  onClick={() => navigate(service.path)}
                />
              </Reveal>
            ))}
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
};

export default memo(Home);
