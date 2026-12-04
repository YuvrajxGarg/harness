import { createFileRoute } from "@tanstack/react-router";

import { validateActionsSearch } from "../components/actions/actions.logic";
import { ActionsPage } from "../components/actions/ActionsPage";

export const Route = createFileRoute("/_chat/actions")({
  validateSearch: validateActionsSearch,
  component: ActionsPage,
});
