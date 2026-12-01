import { useMutation } from "@tanstack/react-query";
import { teamRepositories, type TeamRepositoryInput, type TeamRoom } from "@agentdesk/shared";
import { errorText } from "./team-task-display";

export function TeamRepositories({
  room,
  owner,
  addRepository,
}: {
  room: TeamRoom;
  owner: boolean;
  addRepository: (input: TeamRepositoryInput) => Promise<void>;
}) {
  const add = useMutation({ mutationFn: addRepository });
  return (
    <section className="team-repositories" aria-label="项目仓库">
      <h3>项目仓库</h3>
      <p className="team-muted">启动本机执行器时，使用任务仓库对应的本地目录作为 --repo。</p>
      {teamRepositories(room).map((binding) => (
        <article key={binding.id}>
          <div>
            <strong>{binding.name}</strong>
            <p className="team-repository-address">{binding.repository}</p>
            <p>
              起始提交 <code title={binding.baseRevision}>{binding.baseRevision.slice(0, 12)}</code>
            </p>
          </div>
        </article>
      ))}
      {owner ? (
        <form
          className="cc-modal-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = new FormData(form);
            add.mutate(
              {
                name: String(values.get("name")),
                repository: String(values.get("repository")),
                baseRevision: String(values.get("revision")),
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className="cc-field">
            仓库名称
            <input name="name" required maxLength={100} />
          </label>
          <label className="cc-field">
            仓库 HTTPS 地址
            <input name="repository" type="url" required maxLength={500} />
          </label>
          <label className="cc-field">
            起始提交 SHA
            <input name="revision" required pattern="[a-f0-9]{40}" />
          </label>
          {add.error ? <p role="alert">{errorText(add.error)}</p> : null}
          <button className="cc-primary" disabled={add.isPending}>
            添加仓库
          </button>
        </form>
      ) : null}
    </section>
  );
}
