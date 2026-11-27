import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () =>
  createRouter({
    routeTree,
    // Off on purpose: it would write scroll positions to sessionStorage, and NoPayDF stores nothing.
    scrollRestoration: false,
    defaultPreloadStaleTime: 0,
  });
