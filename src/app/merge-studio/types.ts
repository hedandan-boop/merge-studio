export type WorkflowStage = "theme" | "planning" | "sketch" | "refine";

export type ChainKind = "generator" | "main" | "byproduct";

export type PaletteTier = "low" | "mid" | "high";

export type PaletteStop = {
  id: string;
  color: string;
  ratio: number;
};

export type ProjectSettings = {
  name: string;
  overallTheme: string;
  generatorTileCount: number;
  mainTileCount: number;
  byproductChainCount: number;
  notes: string;
};

export type PaletteBand = {
  id: string;
  tier: PaletteTier;
  label: string;
  stops: PaletteStop[];
};

export type PaletteHistoryEntry = {
  id: string;
  createdAt: number;
  palette: PaletteBand[];
};

export type ReferenceImage = {
  id: string;
  name: string;
  dataUrl: string;
};

export type ChainItem = {
  id: string;
  level: number;
  prompt: string;
  detailedPrompt: string;
  note: string;
  colorOverride: string;
  manualAssetUrl?: string;
};

export type StyleVariant = {
  id: string;
  imageUrl: string;
  createdAt: number;
};

export type GeneratedIcon = {
  id: string;
  itemId: string;
  level: number;
  prompt: string;
  imageUrl: string;
  sourceSheetUrl: string;
  sourceCutoutUrl?: string;
  sourceSheetIndex: number;
  sourceCellIndex: number;
  flipH?: boolean;
  styleVariants?: StyleVariant[];
};

export type ChainVariant = {
  id: string;
  variantIndex: number;
  createdAt: number;
  promptSummary: string;
  sheetUrls: string[];
  cutoutUrls: string[];
  icons: GeneratedIcon[];
  warning?: string;
  inPool?: boolean;
};

export type MergeChain = {
  id: string;
  kind: ChainKind;
  order: number;
  name: string;
  itemCount: number;
  paletteMode: "auto" | "manual";
  palette: PaletteBand[];
  paletteHistory: PaletteHistoryEntry[];
  colorPromptText: string;
  elementPromptText: string;
  referenceImages: ReferenceImage[];
  styleReferenceImages: ReferenceImage[];
  items: ChainItem[];
  variants: ChainVariant[];
  activeVariantId: string | null;
  lastGeneratedAt: number | null;
};

export type ProjectHistoryItem = {
  id: string;
  createdAt: number;
  chainId: string;
  chainName: string;
  variantId: string;
  iconCount: number;
  sheetCount: number;
};

export type MergeProjectData = {
  projectId: string;
  settings: ProjectSettings;
  chains: MergeChain[];
  generationHistory: ProjectHistoryItem[];
  refineSlots?: RefineSlot[];
  refineStyleRef?: RefineStyleRef;
  createdAt: number;
  updatedAt: number;
};

export type SavedProject = {
  id: string;
  name: string;
  updatedAt: number;
  data: MergeProjectData;
};

export type RefineVariant = {
  id: string;
  imageUrl: string;
  createdAt: number;
};

export type RefineIcon = {
  id: string;
  sourceIconId: string;
  chainId: string;
  level: number;
  prompt: string;
  imageUrl: string;
  originalUrl: string;
  refinedUrl?: string;
  refineVariants?: RefineVariant[];
  flipH?: boolean;
  note: string;
  importedAt: number;
};

export type RefineVariantRow = {
  id: string;
  sourceVariantId?: string;
  variantIndex: number;
  createdAt: number;
  icons: RefineIcon[];
  inPool?: boolean;
};

export type RefineSlot = {
  chainId: string;
  chainKind: ChainKind;
  chainName: string;
  variants: RefineVariantRow[];
};

export type RefineStyleRef = {
  imageUrl: string;
  name: string;
  addedAt: number;
};

export type MergePlannerResponse = {
  detectedTheme?: string;
  debugPromptUsed?: string;
  palette: PaletteBand[];
  prompts: string[];
  detailedElements: string[];
  colorText: string;
  elementText: string;
  source: "reference" | "theme" | "fallback";
};
