import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "apps-reai-no",
		compatibilityDate: "2026-12-01",
		entrypoint: "worker.js",
		workersDev: false,
		previewUrls: false,
		observability: {
			enabled: true,
		},
		assets: {
			notFoundHandling: "404-page",
			runWorkerFirst: ["/app/*"],
		},
		...(mode === "ci" ? {} : { domains: ["apps.reai.no"] }),
		env: {
			SESSION_SECRET: bindings.secret(),
			REAI_ORIGIN: bindings.text("https://app.reai.no"),
			SVENN_TIMESHEET_WRITE: bindings.durableObject({
				worker: "apps-reai-no",
				exportName: "SvennTimesheetWrite",
			}),
			ONGOING_WMS_SYNC: bindings.durableObject({
				worker: "apps-reai-no",
				exportName: "OngoingWmsSync",
			}),
			ASSETS: bindings.assets(),
		},
		exports: {
			SvennTimesheetWrite: exports.durableObject({ storage: "sqlite" }),
			OngoingWmsSync: exports.durableObject({ storage: "sqlite" }),
		},
	},
}));
