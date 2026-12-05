import { lazy } from 'react';
import type { ActivityDefinition, ActivityState } from '../../contracts/lesson';

export interface ActivityProps { enabled?: boolean; controlsHost?: HTMLDivElement | null; activity: ActivityDefinition; state: ActivityState; onChange: (state: ActivityState) => void }
const registry = {
  ...(import.meta.env.DEV ? { 'chemistry-lab': { component: lazy(() => import('../labs/ChemistryLab')), canExplore: true, canReveal: false, canReset: false } } : {}),
  'fraction-board': { component: lazy(() => import('./kinds/FractionBoard')), canExplore: true, canReveal: false, canReset: false },
  'plant-builder': { component: lazy(() => import('./kinds/PlantBuilder')), canExplore: true, canReveal: false, canReset: false },
  'counting-board': { component: lazy(() => import('./kinds/CountingBoard')), canExplore: true, canReveal: false, canReset: false },
  'thin-lens': { component: lazy(() => import('./kinds/ThinLens')), canExplore: true, canReveal: false, canReset: true },
  'molecule-builder': { component: lazy(() => import('./kinds/MoleculeBuilder')), canExplore: true, canReveal: false, canReset: true },
  explain: { component: lazy(() => import('./kinds/Explain')), canExplore: false, canReveal: false, canReset: false },
  explore: { component: lazy(() => import('./kinds/Explore')), canExplore: true, canReveal: false, canReset: true },
  reveal: { component: lazy(() => import('./kinds/Reveal')), canExplore: false, canReveal: true, canReset: true },
};
export function lookupActivity(kind: string) {
  return Object.hasOwn(registry, kind) ? registry[kind as keyof typeof registry] : undefined;
}
export function capabilities(activity?: ActivityDefinition) {
  const registered = activity && lookupActivity(activity.kind);
  return { canExplore: registered?.canExplore ?? false, canReveal: registered?.canReveal ?? false,
    canReset: registered?.canReset ?? false, canAnnotate: Boolean(registered && activity?.annotationPolicy === 'ink') };
}
