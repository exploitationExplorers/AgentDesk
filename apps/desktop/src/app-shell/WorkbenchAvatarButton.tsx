import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@agentdesk/ui";
import { AppMark } from "../components/AppMark";
import { saveAvatar } from "../lib/avatar";
import { toast } from "../lib/toast";

export function WorkbenchAvatarButton({ avatar }: { avatar: string }) {
  const { t } = useTranslation("workbench");
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: saveAvatar,
    onSuccess: (settings) => {
      queryClient.setQueryData(["settings"], settings);
      toast(t("brand.avatarUpdated"), { tone: "success" });
    },
    onError: (error) => toast(error.message || t("brand.avatarFailed"), { tone: "danger" }),
  });

  return (
    <>
      <Tooltip content={t("brand.changeAvatar")}>
        <button
          type="button"
          className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl"
          aria-label={t("brand.changeAvatar")}
          onClick={() => fileInput.current?.click()}
        >
          <AppMark src={avatar} className="size-8" />
        </button>
      </Tooltip>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) upload.mutate(file);
        }}
      />
    </>
  );
}
