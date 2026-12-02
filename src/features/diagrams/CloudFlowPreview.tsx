import { useEffect, useRef, useState } from 'react';
import type { CloudPreviewSource, CloudSummary } from '../../lib/storage/cloud';

type Listener = (thumbnail: string | undefined) => void;
type Job = {
  revision: number;
  source?: CloudPreviewSource;
  result?: string;
  listeners: Set<Listener>;
};

export function createCloudPreviewQueue() {
  // One result per flow for the lifetime of the account's App, including
  // completed attempts that produced no image.
  const jobs = new Map<string, Job>();
  let scheduled = false;

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    // Let the list paint and accept input before starting another render.
    setTimeout(() => void runNext(), 0);
  }

  async function runNext() {
    for (const [id, job] of jobs) {
      if (!job.source || !job.listeners.size) continue;
      try {
        const diagram = job.source.readDiagram();
        if (
          diagram.nodes.length ||
          diagram.edges.length ||
          diagram.groups.length
        ) {
          const { createThumbnail } = await import('../export/image');
          job.result = await createThumbnail(diagram);
        }
      } catch {
        // Keep the placeholder for an invalid or unrenderable diagram.
      } finally {
        job.source = undefined;
        if (jobs.get(id) === job) {
          for (const listener of job.listeners) listener(job.result);
        }
        job.listeners.clear();
        scheduled = false;
        schedule();
      }
      return;
    }
    scheduled = false;
  }

  return {
    subscribe(id: string, source: CloudPreviewSource, listener: Listener) {
      let job = jobs.get(id);
      if (!job || job.revision !== source.revision) {
        job = { revision: source.revision, source, listeners: new Set() };
        jobs.set(id, job);
      }
      if (!job.source) {
        listener(job.result);
        return () => {};
      }
      const listeners = job.listeners;
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function CloudFlowPreview({
  entry: { id, thumbnail, previewSource },
  queue,
}: {
  entry: CloudSummary;
  queue: ReturnType<typeof createCloudPreviewQueue>;
}) {
  const target = useRef<HTMLSpanElement>(null);
  const [storedFailed, setStoredFailed] = useState(false);
  const [generated, setGenerated] = useState<string>();
  const stored = storedFailed ? undefined : thumbnail;

  useEffect(() => {
    const element = target.current;
    if (!element || stored || !previewSource) return;
    const subscribe = () => queue.subscribe(id, previewSource, setGenerated);
    if (typeof IntersectionObserver === 'undefined') return subscribe();

    let active = true;
    let unsubscribe: (() => void) | undefined;
    const observer = new IntersectionObserver(([observation]) => {
      if (!active) return;
      if (observation?.isIntersecting) {
        unsubscribe ??= subscribe();
      } else {
        unsubscribe?.();
        unsubscribe = undefined;
      }
    });
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
      unsubscribe?.();
    };
  }, [id, previewSource, queue, stored]);

  const src = stored ?? generated;
  return (
    <span ref={target} className="startup-card-preview" aria-hidden="true">
      {src ? (
        <img
          key={stored ? 'stored' : 'generated'}
          src={src}
          alt=""
          onError={() => {
            if (stored) setStoredFailed(true);
            else setGenerated(undefined);
          }}
        />
      ) : (
        <svg
          data-testid="flow-thumbnail-placeholder"
          width="36"
          height="36"
          viewBox="0 0 36 36"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          focusable="false"
        >
          <rect x="3" y="13" width="10" height="10" rx="2" />
          <rect x="23" y="3" width="10" height="10" rx="2" />
          <rect x="23" y="23" width="10" height="10" rx="2" />
          <path d="M13 18h5M18 8v20M18 8h5M18 28h5" />
        </svg>
      )}
    </span>
  );
}
