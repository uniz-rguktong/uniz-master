import { useState, useEffect, useCallback } from "react";
import { apiClient } from "../../../api/apiClient";
import {
  GET_AVAILABLE_SUBJECTS,
  GET_CURRENT_SUBJECTS,
} from "../../../api/endpoints";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs } from "@/components/ui/tabs";
import CourseRegistration from "./CourseRegistration";
import RegisteredSubjectsPanel, {
  type RegisteredSubjectRow,
} from "./RegisteredSubjectsPanel";

interface Semester {
  id: string;
  name: string;
  status: string;
}

interface CurrentSubjectsResponse {
  semester: Semester | null;
  subjects: RegisteredSubjectRow[];
  semesters?: Array<Semester & { subjects: RegisteredSubjectRow[] }>;
  alreadyRegistered?: boolean;
}

type TabId = "subjects" | "register";

export default function MySubjects({
  studentId,
  branch,
  year,
}: {
  studentId: string;
  branch: string;
  year: string;
}) {
  const [data, setData] = useState<CurrentSubjectsResponse | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("subjects");

  const fetchSubjects = useCallback(async () => {
    if (!studentId) return;
    try {
      setLoading(true);
      const [current, available] = await Promise.all([
        apiClient<CurrentSubjectsResponse>(
          GET_CURRENT_SUBJECTS(studentId),
          {},
          false,
        ),
        apiClient<{
          alreadyRegistered?: boolean;
          isOpen?: boolean;
        }>(GET_AVAILABLE_SUBJECTS(branch, year), {}, false).catch(() => null),
      ]);

      const registered =
        (current?.subjects?.length ?? 0) > 0 ||
        current?.alreadyRegistered ||
        available?.alreadyRegistered;
      const nextRegistrationOpen = available?.isOpen ?? false;

      setData(current);
      setRegistrationOpen(nextRegistrationOpen);
      // When registration is not open, show the semester history (with the
      // upcoming semester marked "Yet to come") instead of an empty tab.
      setActiveTab(
        registered || !nextRegistrationOpen ? "subjects" : "register",
      );
    } catch (err) {
      console.error("Failed to fetch subjects:", err);
    } finally {
      setLoading(false);
    }
  }, [studentId, branch, year]);

  useEffect(() => {
    fetchSubjects();
  }, [fetchSubjects]);

  const hasRegistered = (data?.subjects?.length ?? 0) > 0;
  const showRegisterTab = !hasRegistered && registrationOpen;
  const semesterHistory = data?.semesters || [];

  if (loading) {
    return (
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-11 w-full max-w-sm" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  const tabs = [
    { id: "subjects", label: "My subjects" },
    ...(showRegisterTab ? [{ id: "register", label: "Register" }] : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={hasRegistered ? "Your current semester" : "Course registration"}
      />

      <Tabs
        tabs={tabs}
        value={activeTab}
        onChange={(id) => setActiveTab(id as TabId)}
        label="Semester registration"
      />

      {activeTab === "subjects" ? (
        <div className="space-y-10">
          {semesterHistory.length > 0 ? (
            semesterHistory.map((semester, index) => (
              <RegisteredSubjectsPanel
                key={semester.id}
                semester={semester}
                subjects={semester.subjects}
                emptyTitle={
                  index === 0 ? "Yet to come" : "No registered subjects"
                }
                emptyBody={
                  index === 0
                    ? `Registration for ${semester.name} has not been completed yet.`
                    : `No registered subjects were recorded for ${semester.name}.`
                }
              />
            ))
          ) : (
            <RegisteredSubjectsPanel
              semester={data?.semester ?? null}
              subjects={data?.subjects ?? []}
            />
          )}
        </div>
      ) : showRegisterTab ? (
        <CourseRegistration
          branch={branch}
          year={year}
          onComplete={fetchSubjects}
        />
      ) : (
        <RegisteredSubjectsPanel
          semester={data?.semester ?? null}
          subjects={data?.subjects ?? []}
        />
      )}
    </div>
  );
}
