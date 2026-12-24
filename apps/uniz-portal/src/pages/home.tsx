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
        <section className="bg-navy-900 px-5 pb-40 pt-14 text-center min-[821px]:px-10 min-[821px]:pb-64 min-[821px]:pt-24">
          <p className="text-body text-navy-300">
            {UNIZ_CAMPUS_LABEL} campus platform
          </p>
          <h1 className="mx-auto mt-4 max-w-[24ch] text-balance font-serif text-[34px] font-normal leading-[44px] tracking-[-0.01em] text-white min-[821px]:text-display min-[821px]:leading-[66px]">
            Campus tools for RGUKT Ongole students
          </h1>
          <p className="mx-auto mt-4 max-w-[34rem] text-[17px] leading-[27px] text-navy-300 min-[821px]:text-lede min-[821px]:leading-[30px]">
            Academics, attendance, semester registration, and campus updates in
            one place.
          </p>
          <Button
            size="hero"
            className="mt-8 w-full bg-white text-navy-900 hover:bg-navy-100 hover:text-navy-900 focus-visible:outline-white active:bg-navy-100 active:text-navy-900 min-[821px]:w-auto"
            onMouseEnter={prefetchTurnstile}
            onFocus={prefetchTurnstile}
            onClick={() => navigate("/student/signin")}
          >
            Get started
          </Button>
          <StudentCount />
        </section>

        <Reveal className="mx-auto -mt-28 w-full max-w-[1232px] px-5 min-[821px]:-mt-48 min-[821px]:px-10">
          <div className="mx-auto aspect-[13/12] w-full max-w-[640px] overflow-hidden rounded-xl border border-border bg-tint shadow-[var(--shadow-lg)]">
            <CampusIllustration />
          </div>
        </Reveal>

        <section className="mx-auto w-full max-w-[1232px] px-5 py-16 min-[821px]:px-10 min-[821px]:py-24">
          <h2 className="font-serif text-[28px] font-normal leading-8 tracking-[-0.01em] text-head min-[821px]:text-[36px] min-[821px]:leading-[46px]">
            Services
          </h2>
          <p className="mt-2 text-[17px] leading-[26px] text-text-2">
            Sign in with your university ID or college email.
          </p>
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
      </main>
      <PublicFooter />
    </div>
  );
};

export default memo(Home);
