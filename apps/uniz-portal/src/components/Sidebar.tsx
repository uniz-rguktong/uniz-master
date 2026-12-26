import { useRecoilValue } from "recoil";
import { student } from "../store";
import { useNavigate } from "react-router-dom";
import { useIsAuth } from "../hooks/is_authenticated";
import { useLogout } from "../hooks/useLogout";
import { useStudentData } from "../hooks/student_info";
import {
  useState,
  useEffect,
  lazy,
  Suspense,
  useRef,
  type ReactElement,
} from "react";
import { enableOutingsAndOutpasses } from "@/config/featureFlags";
import {
  Clock,
  CalendarDays,
  GraduationCap,
  CalendarCheck,
  LogOut,
  AlertCircle,
  Lock,
  Home,
  HelpCircle,
  ClipboardCheck,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
} from "lucide-react";
import { Error } from "../App";
import { ConfirmModal } from "./ConfirmPopup";
import {
  StudentPageSkeleton,
  studentContentSkeletonVariant,
} from "./StudentPageSkeleton";
import { NotificationBellButton } from "./NotificationBellButton";
import { AppIcon, Lockup } from "@/components/brand/Mark";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

const Attendance = lazy(() => import("../pages/attendance/Attendance"));
const OutpassOuting = lazy(() => import("../pages/student/outpass&outing"));
const ResetPassword = lazy(() => import("../pages/student/resetpass"));
const RequestComp = lazy(() => import("../pages/student/request-component"));
const Student = lazy(() => import("../pages/student/student"));
const GradeHub = lazy(() => import("../pages/promotions/GradeHub"));
const CurrentSemester = lazy(() => import("../pages/student/CurrentSemester"));
const Registration = lazy(() => import("../pages/student/Registration"));
const Grievance = lazy(() => import("../pages/student/Grievance"));
const SeatingArrangement = lazy(
  () => import("../pages/student/components/SeatingArrangement"),
);
const HelpSupport = lazy(() => import("../pages/student/HelpSupport"));
const Security = lazy(() => import("../pages/student/security"));
const NotificationCenter = lazy(() => import("../pages/NotificationCenter"));
const NoticeBoard = lazy(() => import("./NoticeBoard"));

export { enableOutingsAndOutpasses } from "@/config/featureFlags";

interface MainContent {
  content:
    | "outpass"
    | "outing"
    | "gradehub"
    | "resetpassword"
    | "security"
    | "dashboard"
    | "profile"
    | "requestOuting"
    | "requestOutpass"
    | "attendance"
    | "grievance"
    | "notifications"
    | "notices"
    | "currentSemester"
    | "registration"
    | "seating"
    | "help"
    | "error";
}

const ContentSkeleton = ({ content }: { content: MainContent["content"] }) => (
  <StudentPageSkeleton variant={studentContentSkeletonVariant(content)} />
);

type NavItem = {
  id: string;
  label: string;
  href: string;
  content: MainContent["content"];
  icon: typeof Home;
  section: "top" | "academics" | "account";
};

export default function Sidebar({ content }: MainContent) {
  useIsAuth();
  useStudentData();
  const userData = useRecoilValue<any>(student);
  const navigate = useNavigate();
  const mainRef = useRef<HTMLDivElement>(null);

  const [showConfirm, setShowConfirm] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  // Tablet widths start as an icon rail; the toggle still works afterwards.
  useEffect(() => {
    const query = window.matchMedia(
      "(min-width: 821px) and (max-width: 1099px)",
    );
    const sync = () => setCollapsed(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  // Phone drawer: close on Esc, lock page scroll, close if the viewport grows.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    const wide = window.matchMedia("(min-width: 821px)");
    const onWide = () => wide.matches && setDrawerOpen(false);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    drawerCloseRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    };
  }, [drawerOpen]);

  useEffect(() => {
    // Pull to Refresh Implementation
    let touchStartPos = 0;
    const handleTouchStart = (e: TouchEvent) => {
      if (window.scrollY === 0) {
        touchStartPos = e.touches[0].clientY;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      const touchCurrentPos = e.touches[0].clientY;
      // If pulled down more than 150px while at the top
      if (window.scrollY <= 0 && touchCurrentPos > touchStartPos + 150) {
        window.location.reload();
      }
    };

    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });

    return () => {
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
    };
  }, []);

  const { logout } = useLogout();

  const handleLogout = () => {
    logout();
  };

  const navItems: NavItem[] = [
    {
      id: "dashboard",
      label: "Home",
      href: "/student",
      content: "dashboard",
      icon: Home,
      section: "top",
    },
    ...(enableOutingsAndOutpasses
      ? [
          {
            id: "outing",
            label: "Outing Requests",
            href: "/student/outing",
            content: "outing" as const,
            icon: Clock,
            section: "academics" as const,
          },
          {
            id: "outpass",
            label: "Outpass Requests",
            href: "/student/outpass",
            content: "outpass" as const,
            icon: CalendarDays,
            section: "academics" as const,
          },
        ]
      : []),
    {
      id: "registration",
      label: "Registration",
      href: "/student/registration",
      content: "registration",
      icon: ClipboardCheck,
      section: "academics",
    },
    {
      id: "gradehub",
      label: "Results",
      href: "/student/gradehub",
      content: "gradehub",
      icon: GraduationCap,
      section: "academics",
    },
    {
      id: "attendance",
      label: "Attendance",
      href: "/student/attendance",
      content: "attendance",
      icon: CalendarCheck,
      section: "academics",
    },
    {
      id: "security",
      label: "Security",
      href: "/student/security",
      content: "security",
      icon: ShieldCheck,
      section: "account",
    },
    {
      id: "resetpassword",
      label: "Password",
      href: "/student/resetpassword",
      content: "resetpassword",
      icon: Lock,
      section: "account",
    },
    {
      id: "grievance",
      label: "Grievance",
      href: "/student/grievance",
      content: "grievance",
      icon: AlertCircle,
      section: "account",
    },
    {
      id: "help",
      label: "Help",
      href: "/student/help",
      content: "help",
      icon: HelpCircle,
      section: "account",
    },
  ];

  const contentMap: Record<MainContent["content"], ReactElement> = {
    outing: <OutpassOuting request="outing" />,
    outpass: <OutpassOuting request="outpass" />,
    resetpassword: <ResetPassword />,
    security: <Security />,
    requestOuting: <RequestComp type="outing" />,
    requestOutpass: <RequestComp type="outpass" />,
    dashboard: <Student />,
    profile: <Student key="profile" view="profile" />,
    gradehub: <GradeHub />,
    currentSemester: <CurrentSemester />,
    registration: <Registration />,
    attendance: <Attendance />,
    grievance: <Grievance />,
    notifications: <NotificationCenter portal="student" />,
    notices: <NoticeBoard maxItems={50} />,
    seating: <SeatingArrangement />,
    help: <HelpSupport />,
    error: <Error />,
  };

  const pageName =
    navItems.find((item) => item.content === content)?.label ??
    (content === "notifications"
      ? "Notifications"
      : content === "profile"
        ? "Profile"
        : content === "notices"
          ? "Notices"
          : "uniZ");

  const go = (href: string) => {
    setDrawerOpen(false);
    setMenuOpen(false);
    navigate(href);
  };

  const renderItem = (item: NavItem, compact = collapsed) => {
    const Icon = item.icon;
    const active = content === item.content;
    return (
      <button
        key={item.id}
        type="button"
        title={compact ? item.label : undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => go(item.href)}
        className={cn(
          "relative flex h-11 w-full items-center gap-3 rounded-sm px-3 text-left text-dense transition-colors min-[821px]:h-10 duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          compact && "justify-center px-0",
          active
            ? "bg-navy-800 font-semibold text-white before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-white"
            : "font-medium text-navy-300 hover:bg-white/[0.06] hover:text-white",
        )}
      >
        <Icon size={18} strokeWidth={1.75} aria-hidden />
        {compact ? null : <span className="truncate">{item.label}</span>}
      </button>
    );
  };

  const section = (name: string, items: NavItem[], compact = collapsed) =>
    items.length ? (
      <div>
        {compact ? null : (
          <p className="px-3 pb-1 pt-5 text-caption font-medium text-navy-300">
            {name}
          </p>
        )}
        <div className="flex flex-col gap-0.5">
          {items.map((item) => renderItem(item, compact))}
        </div>
      </div>
    ) : null;

  const navList = (compact: boolean) => (
    <>
      {navItems
        .filter((item) => item.section === "top")
        .map((item) => renderItem(item, compact))}
      {section(
        "Academics",
        navItems.filter((item) => item.section === "academics"),
        compact,
      )}
      {section(
        "Account",
        navItems.filter((item) => item.section === "account"),
        compact,
      )}
    </>
  );

  const userFooter = (compact: boolean) => (
    <div className={cn("flex items-center gap-3", compact && "flex-col")}>
      <Avatar
        size={36}
        src={userData?.profile_url}
        alt={
          userData?.name
            ? `${userData.name} profile photo`
            : "Student profile photo"
        }
        name={userData?.name || "Student"}
      />
      {compact ? null : (
        <div className="min-w-0 flex-1">
          <p className="truncate text-dense font-semibold text-white">
            {userData?.name || "Student"}
          </p>
          <p className="truncate text-small text-navy-300">
            {userData?.email || "Student"}
          </p>
        </div>
      )}
      <button
        type="button"
        onClick={() => {
          setDrawerOpen(false);
          setShowConfirm(true);
        }}
        className="flex h-11 w-11 items-center justify-center rounded-full text-navy-300 hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label="Log out"
      >
        <LogOut size={18} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-surface-2 text-text">
      <aside
        className={cn(
          "fixed bottom-0 left-0 top-0 z-40 hidden flex-col border-r border-[var(--sb-border)] bg-navy-900 min-[821px]:flex",
          collapsed ? "w-[72px]" : "w-[232px]",
        )}
      >
        <div
          className={cn(
            "flex h-16 items-center border-b border-[var(--sb-div)]",
            collapsed ? "justify-center px-2" : "pl-5 pr-3",
          )}
        >
          {collapsed ? (
            <AppIcon title="uniZ" />
          ) : (
            <Lockup height={32} tone="chrome" title="uniZ" />
          )}
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Student">
          {navList(collapsed)}
        </nav>
        <div className="space-y-1 border-t border-[var(--sb-div)] p-3">
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(
              "flex h-11 w-full items-center gap-3 rounded-sm px-3 text-dense font-medium text-navy-300 transition-colors duration-150 hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              collapsed && "justify-center px-0",
            )}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} strokeWidth={1.75} aria-hidden />
            ) : (
              <>
                <PanelLeftClose size={18} strokeWidth={1.75} aria-hidden />
                <span>Collapse</span>
              </>
            )}
          </button>
          {userFooter(collapsed)}
        </div>
      </aside>

      <div
        className={cn(
          "flex min-h-screen flex-col",
          collapsed ? "min-[821px]:pl-[72px]" : "min-[821px]:pl-[232px]",
        )}
      >
        <header className="sticky top-0 z-30 flex h-[60px] items-center gap-1 bg-navy-900 px-2 pt-[env(safe-area-inset-top)] text-white min-[821px]:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation"
            aria-expanded={drawerOpen}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <Menu size={22} strokeWidth={1.75} aria-hidden />
          </button>
          <p className="min-w-0 flex-1 truncate px-1 text-[17px] font-semibold leading-6">
            {pageName}
          </p>
          <NotificationBellButton
            tone="chrome"
            active={content === "notifications"}
          />
          <button
            type="button"
            onClick={() => setMenuOpen((value) => !value)}
            aria-label="Account menu"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
          >
            <Avatar
              size={32}
              src={userData?.profile_url}
              alt=""
              name={userData?.name || "Student"}
            />
          </button>
        </header>

        <header className="sticky top-0 z-30 hidden h-16 items-center justify-end gap-2 border-b border-border bg-bg px-10 min-[821px]:flex">
          <NotificationBellButton active={content === "notifications"} />
          <button
            type="button"
            className="rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label="Account menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            <Avatar
              size={36}
              src={userData?.profile_url}
              alt={
                userData?.name
                  ? `${userData.name} profile photo`
                  : "Student profile photo"
              }
              name={userData?.name || "Student"}
            />
          </button>
        </header>

        {menuOpen ? (
          <div className="fixed right-4 top-16 z-50 w-56 rounded-lg border border-border bg-surface p-2 shadow-md dark:shadow-none min-[821px]:right-10">
            <p className="px-3 py-2 text-dense font-semibold text-head">
              {userData?.name || "Student"}
            </p>
            <p className="px-3 pb-2 text-small text-text-2">
              {userData?.email || ""}
            </p>
            <button
              type="button"
              className="flex h-11 w-full items-center rounded-sm px-3 text-left text-dense font-medium text-text-2 hover:bg-tint"
              onClick={() => go("/student/profile")}
            >
              Your profile
            </button>
            <button
              type="button"
              className="flex h-11 w-full items-center rounded-sm px-3 text-left text-dense font-medium text-text-2 hover:bg-tint"
              onClick={() => setShowConfirm(true)}
            >
              Log out
            </button>
          </div>
        ) : null}

        <main
          ref={mainRef}
          className="flex-1 px-4 py-5 pb-[max(24px,env(safe-area-inset-bottom))] min-[640px]:px-6 min-[640px]:py-6 min-[821px]:px-10 min-[821px]:py-8 min-[821px]:pb-10"
        >
          <Suspense fallback={<ContentSkeleton content={content} />}>
            {contentMap[content] || <Error />}
          </Suspense>
        </main>
      </div>

      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 min-[821px]:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <button
            type="button"
            tabIndex={-1}
            className="absolute inset-0 bg-overlay animate-in fade-in duration-200"
            aria-label="Close navigation"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-[min(86vw,300px)] flex-col border-r border-[var(--sb-border)] bg-navy-900 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-lg animate-in slide-in-from-left duration-200">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--sb-div)] pl-5 pr-2">
              <Lockup height={32} tone="chrome" title="uniZ" />
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation"
                className="flex h-11 w-11 items-center justify-center rounded-full text-navy-300 hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <X size={20} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            <nav
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2"
              aria-label="Student"
            >
              {navList(false)}
            </nav>
            <div className="shrink-0 border-t border-[var(--sb-div)] p-3">
              {userFooter(false)}
            </div>
          </aside>
        </div>
      ) : null}

      <ConfirmModal
        open={showConfirm}
        onClose={() => setShowConfirm(false)}
        onConfirm={handleLogout}
        message="Are you sure you want to end your session?"
      />
    </div>
  );
}
