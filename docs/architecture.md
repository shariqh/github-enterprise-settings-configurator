# Architecture and integration workflow

The configurator is a static web app that helps a platform team agree on a desired state for GitHub Enterprise. It doesn't connect to a tenant, assess compliance, or apply policy.

![Five stages: Plan, Learn, Configure with administrator review, Verify, and Stay current. Product-watch findings feed back into planning through catalog updates.](images/integration-workflow.png)

[Editable Excalidraw source](images/integration-workflow.excalidraw)

| Stage | Status | What happens |
|---|---|---|
| 1. Plan | Shipped | Choose a target profile and priorities, then review the applicable catalog decisions. Export Markdown for people or schema-v2 JSON for re-import and downstream tools. Both formats distinguish draft from final and keep track of review status. |
| 2. Learn | Shipped for Copilot governance | **Learn more** links on Copilot governance decisions and in the Markdown handoff point to specific lessons in [awesome-copilot-governance](https://github.com/beardofedu/awesome-copilot-governance). The managed-settings preview links to the lesson on policy precedence, supported keys, and deployment. The training is optional community guidance, separate from the GitHub Docs links for product mechanics. |
| 3. Configure | Handoff shipped; upstream import guard in progress | Review the Copilot managed-settings preview. If it contains writable values, download the draft `managed-settings.json` or select **Open in the managed-settings builder**. The configurator opens [the community builder](https://github.com/shakerg/enterprise-managed-settings) with the draft encoded in a `#config=j.<base64url JSON>` fragment. The administrator reviews the file and manually commits it to the enterprise's `.github-private` repository for [server-managed delivery](https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/administer-copilot/manage-for-enterprise/use-managed-settings/get-started). Nothing is deployed automatically. |
| 4. Verify | Planned | A verify kit will pair a checklist with the expected baseline. The [live-versus-ideal MCP epic](https://github.com/shariqh/github-enterprise-settings-configurator/issues/9) tracks a separate read-only comparison with observed tenant settings. |
| 5. Stay current | Daily watch shipped; evaluator pending activation | The [product watch](../tooling/product-watch/README.md) scans the GitHub Changelog, selected GitHub Docs pages, and GHES releases daily. It opens or updates `product-watch:review` issues for people to triage, such as the [GHES 3.23 release](https://github.com/shariqh/github-enterprise-settings-configurator/issues/313). Maintainers use those findings to update the catalog that feeds Plan. The separate [Copilot evaluator](copilot-product-watch-evaluation.md) has shipped as a workflow but awaits the `COPILOT_GITHUB_TOKEN` Actions secret. It adds review comments, not catalog changes. |

## What goes into the managed-settings draft

The handoff is available for GitHub Enterprise Cloud on GitHub.com and GHE.com when the selected profile has supported Copilot licensing. On GitHub Enterprise Server, Review shows the handoff as unsupported and links to the [GHES 3.23 Copilot docs](https://docs.github.com/en/enterprise-server@3.23/copilot/copilot-on-ghes/about-copilot-on-ghes). Copilot policy for GHES is configured on the companion GitHub.com or GHE.com account, not on the server.

The preview comes from the current plan in Review; it doesn't require importing a plan export. It shows what can be written and what still needs attention. Only reviewed decisions (including profile-derived decisions treated as reviewed) that map to a documented key and a concrete value are written. Unreviewed decisions and choices that leave a setting unmanaged write nothing. Curated MCP and plugin marketplace allowlists show as **Needs values in the builder**; the draft never writes placeholder values.

[Issue #304](https://github.com/shariqh/github-enterprise-settings-configurator/issues/304) tracks the integration. The [mapping contract](https://github.com/shariqh/github-enterprise-settings-configurator/pull/316), [preview and download](https://github.com/shariqh/github-enterprise-settings-configurator/pull/317), [builder link](https://github.com/shariqh/github-enterprise-settings-configurator/pull/318), and [additional Copilot decisions](https://github.com/shariqh/github-enterprise-settings-configurator/pull/319) have merged. The schema-v2 plan export is not a native builder import. [shakerg/enterprise-managed-settings#39](https://github.com/shakerg/enterprise-managed-settings/pull/39) is open and awaiting approval; it would reject a mistaken plan import without clearing the builder's existing settings.

## Maintaining training links

The decision-to-lesson mapping and upstream commit are in [`src/governanceTraining.ts`](../src/governanceTraining.ts). When updating the pin or adding a lesson, run `node --experimental-strip-types tooling/check-governance-training.mjs` to check the pinned paths against GitHub. `pnpm test` checks the mapping against the catalog without network access. The app links to the lessons; it doesn't bundle them or fetch them in the background.

## What's next

- Build the verify kit and its expected baseline.
- Ask which Copilot clients are in use and whether multiple organizations license the same users.
- Model [Copilot access included with GitHub Enterprise](https://github.com/shariqh/github-enterprise-settings-configurator/issues/235) and its billing implications.
- Redesign the agentic product-watch workflow while keeping human review before catalog changes.
