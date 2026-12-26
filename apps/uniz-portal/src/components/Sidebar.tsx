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
  ChevronLeft,
  ChevronRight,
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

export { enableOutingsAndOutpasses } from "@/config/featureFlags";

interface MainContent {
  content:
    | "outpass"
    | "outing"
    | "gradehub"
    | "resetpassword"
    | "security"
    | "dashboard"
    | "requestOuting"
    | "requestOutpass"
    | "attendance"
    | "grievance"
    | "notifications"
    | "currentSemester"
    | "registration"
    | "seating"
    | "help"
    | "error";
}

const ContentSkeleton = ({ content }: { content: MainContent["content"] }) => (
  <StudentPageSkeleton variant={studentContentSkeletonVariant(content)} />
);

const TAB_BAR_IDS = ["dashboard", "registration", "gradehub", "attendance"];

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
    gradehub: <GradeHub />,
    currentSemester: <CurrentSemester />,
    registration: <Registration />,
    attendance: <Attendance />,
    grievance: <Grievance />,
    notifications: <NotificationCenter portal="student" />,
    seating: <SeatingArrangement />,
    help: <HelpSupport />,
    error: <Error />,
  };

  const pageName =
    navItems.find((item) => item.content === content)?.label ??
    (content === "notifications" ? "Notifications" : "uniZ");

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
          "flex h-11 w-full items-center gap-3 rounded-md px-3 text-left text-dense transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          compact && "justify-center px-0",
          active
            ? "bg-tint font-semibold text-head"
            : "font-medium text-text-2 hover:bg-panel hover:text-head",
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
          <p className="px-3 pb-2 pt-6 text-small font-medium text-text-3">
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
          <p className="truncate text-dense font-semibold text-head">
            {userData?.name || "Student"}
          </p>
          <p className="truncate text-small text-text-3">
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
        className="flex h-11 w-11 items-center justify-center rounded-full text-text-2 hover:bg-tint hover:text-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
          "fixed bottom-0 left-0 top-0 z-40 hidden flex-col border-r border-border bg-surface min-[821px]:flex",
          collapsed ? "w-[72px]" : "w-[248px]",
        )}
      >
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="absolute -right-3 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-text-2 shadow-sm transition-colors hover:bg-tint hover:text-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? (
            <ChevronRight size={16} strokeWidth={2} aria-hidden />
          ) : (
            <ChevronLeft size={16} strokeWidth={2} aria-hidden />
          )}
        </button>
        <div
          className={cn(
            "flex h-16 items-center border-b border-border",
            collapsed ? "justify-center px-2" : "pl-5 pr-3",
          )}
        >
          {collapsed ? (
            <AppIcon title="uniZ" />
          ) : (
            <Lockup height={32} title="uniZ" />
          )}
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Student">
          {navList(collapsed)}
        </nav>
        <div className="border-t border-border p-3">
          {userFooter(collapsed)}
        </div>
      </aside>

      <div
        className={cn(
          "flex min-h-screen flex-col",
          collapsed ? "min-[821px]:pl-[72px]" : "min-[821px]:pl-[248px]",
        )}
      >
        <header className="sticky top-0 z-30 flex h-[60px] items-center gap-1 border-b border-border bg-surface px-2 pt-[env(safe-area-inset-top)] text-head min-[821px]:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation"
            aria-expanded={drawerOpen}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Menu size={22} strokeWidth={1.75} aria-hidden />
          </button>
          <p className="min-w-0 flex-1 truncate px-1 text-[17px] font-semibold leading-6">
            {pageName}
          </p>
          <NotificationBellButton
            className="h-11 w-11"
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

        <header className="sticky top-0 z-30 hidden h-16 items-center justify-end gap-2 border-b border-border bg-surface px-10 min-[821px]:flex">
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
              className="flex h-10 w-full items-center rounded-sm px-3 text-left text-dense font-medium text-text-2 hover:bg-tint"
              onClick={() => setShowConfirm(true)}
            >
              Log out
            </button>
          </div>
        ) : null}

        <main
          ref={mainRef}
          className="flex-1 px-4 py-5 pb-[calc(88px+env(safe-area-inset-bottom))] min-[640px]:px-6 min-[640px]:py-6 min-[821px]:px-10 min-[821px]:py-8 min-[821px]:pb-10"
        >
          <Suspense fallback={<ContentSkeleton content={content} />}>
            {contentMap[content] || <Error />}
          </Suspense>
        </main>
      </div>

      <nav
        aria-label="Quick links"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] min-[821px]:hidden"
      >
        {navItems
          .filter((item) => TAB_BAR_IDS.includes(item.id))
          .map((item) => {
            const Icon = item.icon;
            const active = content === item.content;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => go(item.href)}
                className={cn(
                  "flex h-16 min-w-0 flex-col items-center justify-center gap-1 text-caption focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  active ? "font-semibold text-head" : "font-medium text-text-3",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-14 items-center justify-center rounded-full",
                    active && "bg-tint",
                  )}
                >
                  <Icon size={20} strokeWidth={1.75} aria-hidden />
                </span>
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            );
          })}
      </nav>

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
          <aside className="absolute inset-y-0 left-0 flex w-[min(86vw,300px)] flex-col border-r border-border bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-lg animate-in slide-in-from-left duration-200">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-border pl-5 pr-2">
              <Lockup height={32} title="uniZ" />
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation"
                className="flex h-11 w-11 items-center justify-center rounded-full text-text-2 hover:bg-tint hover:text-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
            <div className="shrink-0 border-t border-border p-3">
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
