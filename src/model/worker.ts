import { approveCampaignPlan } from "./campaign-publication";
import { runPortfolioAATP } from "./portfolio-aatp";
import { previewCampaignChange } from "./campaign-transaction";
/// <reference lib="webworker" />
import { calculateIBP } from "./ibp";
import {
  initialBusiness,
  calculateBusiness,
  optimizeShortage,
  coverAllDemand,
} from "./business-engine";
import { buildCampaigns } from "./campaigns";
import { configuredData } from "./business-data";
self.onmessage = (e) => {
  const { id, data, config, orders } = e.data;
  try {
    const result =
      e.data.kind === "approve-campaign-plan"
        ? approveCampaignPlan(data, e.data.workspace, e.data.month.split(","))
        : e.data.kind === "shortage-all"
          ? coverAllDemand(data, e.data.workspace)
          : e.data.kind === "portfolio-aatp"
            ? runPortfolioAATP(data, e.data.workspace)
            : e.data.kind === "shortage-auto"
              ? optimizeShortage(data, e.data.workspace, e.data.shortageSlice)
              : e.data.kind === "campaign-command"
                ? previewCampaignChange(
                    data,
                    e.data.workspace,
                    e.data.month,
                    e.data.command,
                  )
                : e.data.kind === "initial"
                  ? initialBusiness(data)
                  : e.data.kind === "business"
                    ? calculateBusiness(data, e.data.workspace)
                    : e.data.kind === "campaigns"
                      ? buildCampaigns(
                          configuredData(data, e.data.workspace.config),
                          e.data.workspace,
                          e.data.month,
                        )
                      : null;
    self.postMessage(
      result
        ? { id, workspace: result }
        : { id, plan: calculateIBP(data, config, orders) },
    );
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message });
  }
};
