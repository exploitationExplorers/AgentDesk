import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppSettings } from "@agentdesk/shared";
import {
  Button,
  Card,
  Field,
  Input,
  LIQUID_ACCENTS,
  Segmented,
  Select,
  cn,
  runLiquidThemeWave,
  type LiquidAccent,
} from "@agentdesk/ui";
import { AppMark } from "../../../components/AppMark";
import { api } from "../../../lib/api";
import { saveAvatar } from "../../../lib/avatar";
import { toast } from "../../../lib/toast";
import { checkForUpdates, isTauri } from "../../../lib/tauri";
import { applyAccent, applyGlassBlur, applyTheme, useUi, type Theme } from "../../../stores/ui";
import { LanguageSetting } from "./LanguageSetting";
import { ProjectFolders } from "./ProjectFolders";

export function GeneralTab() {
  return (
    <div className="grid max-w-3xl gap-5">
      <LanguageSetting />
      <GeneralSettingsForm />
    </div>
  );
}

function GeneralSettingsForm() {
  const { t } = useTranslation("settings");
  const { t: tWorkbench } = useTranslation("workbench");
  const formId = useId();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const theme = useUi((state) => state.theme);
  const setTheme = useUi((state) => state.setTheme);
  const accent = useUi((state) => state.accent);
  const setAccent = useUi((state) => state.setAccent);
  const glassBlur = useUi((state) => state.glassBlur);
  const setGlassBlur = useUi((state) => state.setGlassBlur);
  const changeTheme = (next: Theme) => {
    runLiquidThemeWave({
      applyTheme: () => {
        setTheme(next);
        applyTheme(next);
      },
    });
  };
  const changeAccent = (next: LiquidAccent) => {
    setAccent(next);
    applyAccent(next);
  };
  const [form, setForm] = useState<AppSettings | null>(null);
  useEffect(() => {
    if (!data) return;
    setForm((current) =>
      current ? { ...current, scanRoots: data.scanRoots, avatar: data.avatar } : data,
    );
  }, [data]);

  const save = useMutation({
    mutationFn: (settings: AppSettings) => api.updateSettings(settings),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["health"] });
    },
  });
  const update = useMutation({ mutationFn: checkForUpdates });
  const avatarInput = useRef<HTMLInputElement>(null);
  const avatar = useMutation({
    mutationFn: saveAvatar,
    onSuccess: (next) => {
      queryClient.setQueryData(["settings"], next);
      setForm(next);
      toast(next.avatar ? t("general.avatarUpdated") : t("general.avatarReset"), {
        tone: "success",
      });
    },
    onError: (error: Error) =>
      toast(error.message || t("general.avatarFailed"), { tone: "danger" }),
  });

  const saveFolders = useMutation({
    mutationFn: (scanRoots: string[]) => api.updateSettings({ scanRoots }),
    onSuccess: (next) => {
      setForm((current) => (current ? { ...current, scanRoots: next.scanRoots } : next));
      queryClient.setQueryData<AppSettings>(["settings"], (prev) =>
        prev ? { ...prev, scanRoots: next.scanRoots } : next,
      );
    },
    onError: (error: Error) =>
      toast(error.message || t("general.foldersSaveFailed"), { tone: "danger" }),
  });

  if (!form) return null;

  const persist = () => save.mutate(form);

  return (
    <>
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <AppMark src={form.avatar} className="h-14 w-14 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">{t("general.avatar")}</h3>
          <p className="mt-1 text-[12.5px] text-subtle">{t("general.avatarDescription")}</p>
        </div>
        <input
          ref={avatarInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) avatar.mutate(file);
          }}
        />
        <Button
          variant="secondary"
          loading={avatar.isPending && avatar.variables !== null}
          onClick={() => avatarInput.current?.click()}
        >
          {t("general.uploadAvatar")}
        </Button>
        {form.avatar ? (
          <Button variant="ghost" disabled={avatar.isPending} onClick={() => avatar.mutate(null)}>
            {t("general.resetAvatar")}
          </Button>
        ) : null}
      </Card>
      <Card className="grid gap-4 p-5">
        <h3 className="text-[14px] font-semibold">{t("general.projects")}</h3>
        <ProjectFolders
          folders={form.scanRoots}
          busy={saveFolders.isPending}
          onChange={(scanRoots, added) =>
            saveFolders.mutate(scanRoots, {
              onSuccess: () => {
                if (added) toast(t("general.foldersSaved"), { tone: "success" });
              },
            })
          }
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("general.cursorCommand")} htmlFor={`${formId}-cursor`}>
            <Input
              id={`${formId}-cursor`}
              value={form.cursorCommand}
              onChange={(e) => setForm({ ...form, cursorCommand: e.target.value })}
            />
          </Field>
          <Field label={t("general.claudeCommand")} htmlFor={`${formId}-claude`}>
            <Input
              id={`${formId}-claude`}
              value={form.claudeCommand}
              onChange={(e) => setForm({ ...form, claudeCommand: e.target.value })}
            />
          </Field>
        </div>
      </Card>

      <Card className="grid gap-4 p-5">
        <h3 className="text-[14px] font-semibold">{t("general.feedAndNetwork")}</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t("general.feedSchedule")}
            htmlFor={`${formId}-schedule`}
            hint={t("general.feedScheduleHint")}
          >
            <Input
              id={`${formId}-schedule`}
              type="time"
              value={form.feedSchedule}
              onChange={(e) => setForm({ ...form, feedSchedule: e.target.value })}
            />
          </Field>
          <Field
            label={t("general.feedLanguages")}
            htmlFor={`${formId}-languages`}
            hint={t("general.feedLanguagesHint")}
          >
            <Input
              id={`${formId}-languages`}
              value={form.feedLanguages.map((l) => l || "all").join(", ")}
              onChange={(e) =>
                setForm({
                  ...form,
                  feedLanguages: e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .map((s) => (s === "all" ? "" : s)),
                })
              }
            />
          </Field>
        </div>
        <Field
          label={t("general.proxy")}
          htmlFor={`${formId}-proxy`}
          hint={t("general.proxyHint", { proxy: health.data?.proxy ?? t("general.noProxy") })}
        >
          <Input
            id={`${formId}-proxy`}
            value={form.proxy}
            onChange={(e) => setForm({ ...form, proxy: e.target.value })}
            placeholder="http://127.0.0.1:7890"
          />
        </Field>
      </Card>

      <Card className="grid gap-4 p-5">
        <h3 className="text-[14px] font-semibold">{t("general.deploymentAndAppearance")}</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t("general.browser")}
            htmlFor={`${formId}-browser`}
            hint={t("general.browserHint")}
          >
            <Select
              id={`${formId}-browser`}
              value={form.browserChannel}
              onChange={(e) =>
                setForm({
                  ...form,
                  browserChannel: e.target.value as AppSettings["browserChannel"],
                })
              }
            >
              <option value="msedge">Microsoft Edge</option>
              <option value="chrome">Google Chrome</option>
            </Select>
          </Field>
          <Field label={t("general.theme")}>
            <Segmented
              label={t("general.theme")}
              value={theme}
              onChange={changeTheme}
              options={[
                { value: "dark", label: t("general.dark") },
                { value: "light", label: t("general.light") },
                { value: "system", label: t("general.system") },
              ]}
            />
          </Field>
          <Field label={tWorkbench("theme.accent")}>
            <div
              role="radiogroup"
              aria-label={tWorkbench("theme.accent")}
              className="flex h-9 items-center gap-2.5"
            >
              {LIQUID_ACCENTS.map((item) => {
                const active = item.id === accent;
                const swatchLabel = tWorkbench(`theme.accents.${item.id}`);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={swatchLabel}
                    title={swatchLabel}
                    style={{ backgroundColor: item.swatch }}
                    className={cn("ad-liquid-swatch", active && "is-active")}
                    onClick={() => changeAccent(item.id)}
                  />
                );
              })}
            </div>
          </Field>
          <Field label={`backdrop-filter (${glassBlur}px)`}>
            <input
              type="range"
              min={10}
              max={48}
              value={glassBlur}
              onChange={(event) => {
                const next = Number(event.target.value);
                setGlassBlur(next);
                applyGlassBlur(next);
              }}
              className="h-9 w-full cursor-pointer accent-brand"
            />
          </Field>
        </div>
      </Card>

      <div className="flex items-center gap-3">
        <Button variant="primary" loading={save.isPending} onClick={persist}>
          {t("general.save")}
        </Button>
        {save.isSuccess ? (
          <span className="text-[12px] text-success">{t("general.saved")}</span>
        ) : null}
        {save.error ? <span className="text-[12px] text-danger">{save.error.message}</span> : null}
      </div>

      <Card className="grid gap-2 break-words p-5 text-[12.5px] text-muted">
        <h3 className="text-[14px] font-semibold text-fg">{t("general.about")}</h3>
        <p>{t("general.version", { version: health.data?.version ?? "" })}</p>
        {isTauri() ? (
          <div className="mt-2">
            <Button
              size="sm"
              variant="secondary"
              loading={update.isPending}
              onClick={() => update.mutate()}
            >
              {t("general.checkForUpdates")}
            </Button>
            {update.isSuccess && !update.data ? (
              <span className="ml-3 text-success">{t("general.upToDate")}</span>
            ) : null}
            {update.error ? <span className="ml-3 text-danger">{update.error.message}</span> : null}
          </div>
        ) : null}
      </Card>
    </>
  );
}
