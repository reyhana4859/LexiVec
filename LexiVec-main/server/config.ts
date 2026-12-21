import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { AppConfig, LogLevel } from './models.ts';
import { createLogger, setLogLevel } from './logger.ts';

const log = createLogger('config');
const ROOT_DIR = process.cwd();
const CONFIG_PATH = path.resolve(ROOT_DIR, 'config', 'settings.yaml');

const DEFAULT_CONFIG: AppConfig = {
  app: {
    name: 'HybridRAG Workbench',
    phase_active: 4,
    log_level: 'info',
  },
  server: {
    port: 3000,
    max_upload_mb: 15,
    allowed_extensions: ['.pdf', '.md', '.txt'],
  },
  ingestion: {
    chunk_size_chars: 900,
    chunk_overlap_chars: 150,
    min_chunk_chars: 80,
    preserve_headings: true,
  },
  embeddings: {
    provider: 'gemini',
    model: 'gemini-embedding-2',
    batch_size: 16,
    max_retries: 3,
  },
  vector_store: {
    backend: 'local_json',
    similarity_metric: 'cosine',
    data_dir: 'data/store',
  },
  retrieval: {
    dense_top_k: 6,
    min_similarity: 0.25,
    hybrid_candidate_count: 30,
    hybrid_top_k: 5,
    rrf_k: 60,
    reranker_enabled: false,
    reranker_model: 'BAAI/bge-reranker-base',
  },
};

let currentConfig: AppConfig = structuredClone(DEFAULT_CONFIG);

export function loadConfig(): AppConfig {
  try {
    const rawYaml = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = YAML.parse(rawYaml) as Partial<AppConfig> | null;
    currentConfig = {
      app: {
        ...DEFAULT_CONFIG.app,
        ...(parsed?.app ?? {}),
      },
      server: {
        ...DEFAULT_CONFIG.server,
        ...(parsed?.server ?? {}),
        port: Number(process.env.PORT ?? parsed?.server?.port ?? DEFAULT_CONFIG.server.port),
      },
      ingestion: {
        ...DEFAULT_CONFIG.ingestion,
        ...(parsed?.ingestion ?? {}),
      },
      embeddings: {
        ...DEFAULT_CONFIG.embeddings,
        ...(parsed?.embeddings ?? {}),
      },
      vector_store: {
        ...DEFAULT_CONFIG.vector_store,
        ...(parsed?.vector_store ?? {}),
      },
      retrieval: {
        ...DEFAULT_CONFIG.retrieval,
        ...(parsed?.retrieval ?? {}),
      },
    };
    setLogLevel(currentConfig.app.log_level);
    log.info('Loaded configuration from config/settings.yaml', {
      chunk_size: currentConfig.ingestion.chunk_size_chars,
      chunk_overlap: currentConfig.ingestion.chunk_overlap_chars,
      embedding_model: currentConfig.embeddings.model,
      dense_top_k: currentConfig.retrieval.dense_top_k,
    });
  } catch (err) {
    log.warn('Failed to read config/settings.yaml; using defaults', {
      error: err instanceof Error ? err.message : String(err),
    });
    currentConfig = structuredClone(DEFAULT_CONFIG);
  }
  return currentConfig;
}

export function getConfig(): AppConfig {
  return currentConfig;
}

export function getRawYaml(): string {
  try {
    return fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch {
    return YAML.stringify(currentConfig);
  }
}

export function getDataStoreDir(): string {
  const target = path.resolve(ROOT_DIR, currentConfig.vector_store.data_dir);
  // Confinement check: store must stay inside workspace root
  if (!target.startsWith(ROOT_DIR + path.sep)) {
    throw new Error('Configured data_dir must remain inside the workspace root');
  }
  fs.mkdirSync(target, { recursive: true });
  return target;
}

export function updateConfig(patch: {
  ingestion?: Partial<AppConfig['ingestion']>;
  retrieval?: Partial<AppConfig['retrieval']>;
  app?: { log_level?: LogLevel };
}): AppConfig {
  const next = structuredClone(currentConfig);

  if (patch.ingestion) {
    if (patch.ingestion.chunk_size_chars !== undefined) {
      const val = Math.round(Number(patch.ingestion.chunk_size_chars));
      if (!Number.isFinite(val) || val < 200 || val > 4000) {
        throw new Error('chunk_size_chars must be between 200 and 4000');
      }
      next.ingestion.chunk_size_chars = val;
    }
    if (patch.ingestion.chunk_overlap_chars !== undefined) {
      const val = Math.round(Number(patch.ingestion.chunk_overlap_chars));
      if (!Number.isFinite(val) || val < 0 || val >= next.ingestion.chunk_size_chars) {
        throw new Error('chunk_overlap_chars must be between 0 and chunk_size_chars - 1');
      }
      next.ingestion.chunk_overlap_chars = val;
    }
    if (patch.ingestion.preserve_headings !== undefined) {
      next.ingestion.preserve_headings = Boolean(patch.ingestion.preserve_headings);
    }
  }

  if (patch.retrieval) {
    if (patch.retrieval.dense_top_k !== undefined) {
      const val = Math.round(Number(patch.retrieval.dense_top_k));
      if (!Number.isFinite(val) || val < 1 || val > 25) {
        throw new Error('dense_top_k must be between 1 and 25');
      }
      next.retrieval.dense_top_k = val;
    }
    if (patch.retrieval.hybrid_candidate_count !== undefined) {
      const val = Math.round(Number(patch.retrieval.hybrid_candidate_count));
      if (!Number.isFinite(val) || val < 1 || val > 50) throw new Error('hybrid_candidate_count must be between 1 and 50');
      next.retrieval.hybrid_candidate_count = val;
    }
    if (patch.retrieval.hybrid_top_k !== undefined) {
      const val = Math.round(Number(patch.retrieval.hybrid_top_k));
      if (!Number.isFinite(val) || val < 1 || val > 25) throw new Error('hybrid_top_k must be between 1 and 25');
      next.retrieval.hybrid_top_k = val;
    }
    if (patch.retrieval.rrf_k !== undefined) {
      const val = Math.round(Number(patch.retrieval.rrf_k));
      if (!Number.isFinite(val) || val < 1 || val > 200) throw new Error('rrf_k must be between 1 and 200');
      next.retrieval.rrf_k = val;
    }
    if (patch.retrieval.reranker_enabled !== undefined) next.retrieval.reranker_enabled = Boolean(patch.retrieval.reranker_enabled);
    if (patch.retrieval.reranker_model !== undefined) next.retrieval.reranker_model = String(patch.retrieval.reranker_model).trim() || DEFAULT_CONFIG.retrieval.reranker_model;
    if (patch.retrieval.min_similarity !== undefined) {
      const val = Number(patch.retrieval.min_similarity);
      if (!Number.isFinite(val) || val < 0 || val > 1) {
        throw new Error('min_similarity must be between 0 and 1');
      }
      next.retrieval.min_similarity = Number(val.toFixed(2));
    }
  }

  if (patch.app?.log_level) {
    const allowed: LogLevel[] = ['debug', 'info', 'warn', 'error'];
    if (!allowed.includes(patch.app.log_level)) {
      throw new Error('Invalid log_level');
    }
    next.app.log_level = patch.app.log_level;
  }

  currentConfig = next;
  setLogLevel(currentConfig.app.log_level);

  const yamlText = `# RAG Pipeline with Hybrid Search — Configuration (Phase 0)\n${YAML.stringify(next)}`;
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, yamlText, 'utf8');

  log.info('Updated configuration and persisted config/settings.yaml', {
    chunk_size: next.ingestion.chunk_size_chars,
    chunk_overlap: next.ingestion.chunk_overlap_chars,
    dense_top_k: next.retrieval.dense_top_k,
    min_similarity: next.retrieval.min_similarity,
    log_level: next.app.log_level,
  });

  return currentConfig;
}
