import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Box,
  Check,
  ChevronRight,
  FileUp,
  GitBranch,
  ListTree,
  Plus,
} from "lucide-react";
import { Button, cn, Dialog } from "@agentdesk/ui";
import { TeamSession, type TeamProjectTemplate, type TeamRoomSetupInput } from "@agentdesk/shared";
import { http } from "../../lib/http";
import { isTeamHost, teamRequest } from "./team-api";
import { TeamProjectForm, type TeamProjectDraft } from "./TeamProjectForm";
import {
  TeamProjectTemplatePicker,
  type TeamProjectTemplatePreview,
} from "./TeamProjectTemplatePicker";

type ProjectCreationStep = "start" | "import" | "details";

const EMPTY_PROJECT_DRAFT: TeamProjectDraft = {
  name: "",
  goal: "",
  repository: "",
};

const projectChoiceClass =
  "flex min-w-0 items-center gap-3 rounded-xl border border-border bg-surface p-3 text-left transition-colors hover:border-border-strong hover:bg-accent focus-visible:outline-2 focus-visible:outline-brand";
const projectIconClass =
  "grid size-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand";

type TeamProjectCreationDialogProps = {
  existingSessions?: TeamSession[];
  onClose: () => void;
  onCreated?: (session: TeamSession) => void;
  onDraft?: (draft: TeamRoomSetupInput) => void;
  onOpenExisting?: (session: TeamSession) => void;
  setupCode?: string;
  returnFocus: () => void;
};

export function TeamProjectCreationDialog({
  existingSessions,
  onClose,
  onCreated,
  onDraft,
  onOpenExisting,
  setupCode,
  returnFocus,
}: TeamProjectCreationDialogProps) {
  const { t } = useTranslation("team");
  const formId = useId();
  const manualButton = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const importHeading = useRef<HTMLHeadingElement>(null);
  const focusOnReturn = useRef(manualButton);
  const [appliedTemplate, setAppliedTemplate] = useState<TeamProjectTemplate>();
  const [step, setStep] = useState<ProjectCreationStep>("start");
  const [draft, setDraft] = useState(EMPTY_PROJECT_DRAFT);
  const [preview, setPreview] = useState<TeamProjectTemplatePreview>({ status: "empty" });

  const createProject = useMutation({
    mutationFn: async (input: TeamRoomSetupInput) =>
      TeamSession.parse(
        isTeamHost()
          ? await teamRequest<unknown>("/create/project-setup", undefined, {
              code: setupCode,
              project: input,
            })
          : await http.post<unknown>("/team/rooms", input),
      ),
    onSuccess: onCreated,
  });

  useEffect(() => {
    if (step === "import") importHeading.current?.focus();
    if (step === "start") focusOnReturn.current.current?.focus();
  }, [step]);

  function startManualProject() {
    if (appliedTemplate) {
      setAppliedTemplate(undefined);
      setDraft(EMPTY_PROJECT_DRAFT);
      createProject.reset();
    }
    focusOnReturn.current = manualButton;
    setStep("details");
  }

  function applyTemplate(template: TeamProjectTemplate) {
    if (appliedTemplate !== template) {
      const { name, goal, repository, baseRevision, additionalRepositories } = template;
      setDraft({ name, goal, repository, baseRevision, additionalRepositories });
      setAppliedTemplate(template);
      createProject.reset();
    }
    setStep("details");
  }

  function goBack() {
    setStep(step === "details" && appliedTemplate ? "import" : "start");
  }

  const detailsVisible = step === "details";
  const steps = [
    { label: t("projectForm.steps.source"), icon: ListTree, active: !detailsVisible },
    { label: t("projectForm.steps.details"), icon: Box, active: detailsVisible },
    { label: t("projectForm.steps.complete"), icon: Check, active: false },
  ];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !createProject.isPending) onClose();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        manualButton.current?.focus();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
      title={t("dialogs.createProject")}
      description={t("projectForm.description")}
      closeLabel={t("page.close")}
      className="w-[min(880px,94vw)]"
      footer={
        step !== "start" && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={createProject.isPending}
              onClick={goBack}
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t("projectForm.back")}
            </Button>
            {detailsVisible ? (
              <Button
                key="create-project"
                type="submit"
                variant="primary"
                form={formId}
                loading={createProject.isPending}
                disabled={isTeamHost() && !setupCode}
              >
                {onDraft ? t("gateway.useDraft") : t("projectForm.submit")}
              </Button>
            ) : preview.status === "ready" ? (
              <Button
                key="apply-template"
                type="button"
                variant="primary"
                onClick={() => applyTemplate(preview.template)}
              >
                {t("projectForm.template.apply")}
                <ChevronRight aria-hidden="true" className="size-4" />
              </Button>
            ) : null}
          </div>
        )
      }
    >
      <div className="grid min-w-0 gap-4 md:grid-cols-[10rem_minmax(0,1fr)]">
        <ol
          aria-label={t("projectForm.steps.label")}
          className="grid grid-cols-3 content-start gap-1 border-b border-border pb-3 md:grid-cols-1 md:border-b-0 md:border-r md:pb-0 md:pr-3"
        >
          {steps.map(({ label, icon: Icon, active }) => (
            <li
              key={label}
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex min-w-0 flex-wrap items-center gap-1.5 rounded-lg px-2 py-2 text-xs md:flex-nowrap",
                active ? "bg-accent font-medium text-accent-fg" : "text-muted",
              )}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label}
            </li>
          ))}
        </ol>
        <div className="min-w-0">
          {step === "start" && (
            <div className="group grid gap-3 motion-safe:animate-fade-in lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
              <div className="grid gap-2">
                <button
                  ref={manualButton}
                  type="button"
                  className={projectChoiceClass}
                  onClick={startManualProject}
                >
                  <span className={projectIconClass}>
                    <Plus aria-hidden="true" className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t("projectForm.manual")}</span>
                    <span className="block text-xs text-muted">
                      {t("projectForm.manualDescription")}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
                </button>
                <button
                  ref={importButton}
                  type="button"
                  data-template-choice=""
                  className={projectChoiceClass}
                  onClick={() => {
                    focusOnReturn.current = importButton;
                    setStep("import");
                  }}
                >
                  <span className={projectIconClass}>
                    <FileUp aria-hidden="true" className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">
                      {t("projectForm.template.choose")}
                    </span>
                    <span className="block text-xs text-muted">
                      {t("projectForm.template.description")}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
                </button>
              </div>
              <div
                aria-hidden="true"
                className="hidden content-center gap-2 rounded-xl border border-border bg-linear-to-br from-brand/10 to-surface p-3 lg:grid"
              >
                <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-2.5 py-2 text-xs font-semibold">
                  <Box className="size-4 text-brand" />
                  {t("projectForm.template.projectRoom")}
                </div>
                <div className="ml-2 grid gap-1.5 border-l border-brand/25 pl-2 motion-safe:transition-transform motion-safe:group-has-[[data-template-choice]:is(:hover,:focus-visible)]:translate-x-1">
                  {[
                    t("projectForm.template.primaryRepository"),
                    t("projectForm.template.extraRepository"),
                  ].map((label) => (
                    <div
                      key={label}
                      className="flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-muted"
                    >
                      <GitBranch className="size-4 shrink-0 text-brand" />
                      {label}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          <section hidden={step !== "import"} className="min-w-0 motion-safe:animate-fade-in">
            <h3
              ref={importHeading}
              tabIndex={-1}
              className="mb-3 text-base font-semibold outline-none"
            >
              {t("projectForm.template.choose")}
            </h3>
            <TeamProjectTemplatePicker
              preview={preview}
              onPreviewChange={setPreview}
              existingSessions={existingSessions}
              onOpenExisting={
                onOpenExisting
                  ? (session) => {
                      onOpenExisting(session);
                      onClose();
                    }
                  : undefined
              }
            />
          </section>
          <section hidden={!detailsVisible} className="min-w-0 motion-safe:animate-fade-in">
            <h3 className="mb-3 text-base font-semibold">{t("projectForm.steps.details")}</h3>
            <TeamProjectForm
              id={formId}
              active={detailsVisible}
              focusField={appliedTemplate ? "owner" : "name"}
              draft={draft}
              setupCode={setupCode}
              busy={createProject.isPending}
              needsSetup={isTeamHost() && !setupCode}
              error={createProject.error}
              onChange={setDraft}
              onSubmit={onDraft ?? createProject.mutate}
            />
          </section>
        </div>
      </div>
    </Dialog>
  );
}
