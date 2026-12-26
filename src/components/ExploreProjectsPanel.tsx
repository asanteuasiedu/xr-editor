import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CloudProjectWithProfile } from '../types/cloudProject';
import type { ExternalFeaturedExperience } from '../types/externalExperience';
import { resolveExplorePreviewUrl } from '../utils/explorePreview';
import { CloseIcon, CompassIcon, RefreshIcon, SparklesIcon } from './icons';
import ExternalExperienceCardMedia from './ExternalExperienceCardMedia';
import ExploreParticleBar from './ExploreParticleBar';
import { usePanelPresence } from './usePanelPresence';
import './ExploreProjectsPanel.css';

type ExploreProjectsPanelProps = {
  isOpen: boolean;
  projects: CloudProjectWithProfile[];
  featuredExperiences: ExternalFeaturedExperience[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onOpenProject: (project: CloudProjectWithProfile) => void;
  onOpenExternalExperience: (experience: ExternalFeaturedExperience) => void;
};

function formatUpdatedDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Updated recently';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function getCreatorLabel(project: CloudProjectWithProfile) {
  const displayName = project.creator_profile?.display_name?.trim();
  if (displayName) {
    return displayName;
  }

  const organization = project.creator_profile?.organization?.trim();
  if (organization) {
    return organization;
  }

  return 'Udēēsa Creator';
}

function getInitials(label: string) {
  const words = label
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 2);

  if (words.length === 0) {
    return 'U';
  }

  return words.map((word) => word[0]?.toUpperCase() ?? '').join('');
}

function getExternalAudienceLabel(experience: ExternalFeaturedExperience) {
  return experience.targetAudience?.trim() || experience.organization?.trim() || 'Featured Experience';
}

function CommunityProjectPreview({ project }: { project: CloudProjectWithProfile }) {
  const preview = resolveExplorePreviewUrl(project.thumbnail_url);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!preview || preview === failedUrl) {
    return (
      <div className="profile-experience-placeholder" aria-hidden="true">
        <span>360</span>
      </div>
    );
  }
  return (
    <img
      src={preview}
      alt={project.title || 'Published experience preview'}
      loading="lazy"
      decoding="async"
      onError={() => setFailedUrl(preview)}
    />
  );
}

type ExperienceCardProps = {
  index: number;
  title: string;
  preview: ReactNode;
  audience?: string;
  children: ReactNode;
  onOpen: () => void;
  disabled?: boolean;
};

function ExperienceCard({ index, title, preview, audience, children, onOpen, disabled }: ExperienceCardProps) {
  return (
    <article
      className={`explore-card ${audience ? 'external-experience-card' : 'explore-project-card'}`}
      style={{ animationDelay: `${Math.min(index, 5) * 42}ms` }}
      role="listitem"
    >
      <div className="profile-experience-media explore-card-preview">
        {preview}
        <div className="explore-card-badges">
          <span>{audience ? 'Featured' : 'Published'}</span>
          {audience && <span>{audience}</span>}
        </div>
      </div>
      <div className="explore-card-body">
        <h4>
          <button type="button" className="profile-experience-card-button" onClick={onOpen} disabled={disabled}>
            <span><span className="sr-only">Open experience </span>{title}</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 19 19 5M6 5h13v13" />
            </svg>
          </button>
        </h4>
        {children}
      </div>
    </article>
  );
}

function ExploreProjectsPanel({
  isOpen,
  projects,
  featuredExperiences,
  loading,
  error,
  onClose,
  onRefresh,
  onOpenProject,
  onOpenExternalExperience
}: ExploreProjectsPanelProps) {
  const panel = usePanelPresence(isOpen, onClose);
  const refreshButton = useRef<HTMLButtonElement>(null);
  // Once filtering starts, remounting a match should not replay its entrance.
  const [search, setSearch] = useState<string | null>(null);
  const searchQuery = search ?? '';
  const [action, setAction] = useState<'refresh' | 'open' | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSearch(null);
      setAction(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (loading || !action) return;
    if (error || action === 'open') {
      setAction(null);
      return;
    }
    const timer = window.setTimeout(() => setAction(null), 1600);
    return () => window.clearTimeout(timer);
  }, [action, loading, error]);

  const refreshPending = loading && action === 'refresh';
  const refresh = () => {
    if (refreshPending) return;
    setAction('refresh');
    onRefresh();
  };

  const filteredProjects = useMemo(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase();
    if (!trimmedQuery) {
      return projects;
    }

    return projects.filter((project) => {
      const creatorLabel = getCreatorLabel(project).toLowerCase();
      const organization = project.creator_profile?.organization?.toLowerCase() ?? '';
      const title = project.title.toLowerCase();
      const description = project.description?.toLowerCase() ?? '';

      return (
        title.includes(trimmedQuery) ||
        description.includes(trimmedQuery) ||
        creatorLabel.includes(trimmedQuery) ||
        organization.includes(trimmedQuery)
      );
    });
  }, [projects, searchQuery]);

  const filteredFeaturedExperiences = useMemo(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase();
    if (!trimmedQuery) {
      return featuredExperiences;
    }

    return featuredExperiences.filter((experience) => {
      const searchFields = [
        experience.title,
        experience.description ?? '',
        experience.organization ?? '',
        experience.location ?? '',
        getExternalAudienceLabel(experience),
        ...(experience.tags ?? [])
      ];

      return searchFields.some((field) => field.toLowerCase().includes(trimmedQuery));
    });
  }, [featuredExperiences, searchQuery]);

  const totalVisibleExperiences = filteredFeaturedExperiences.length + filteredProjects.length;
  const opening = loading && action === 'open';
  const refreshing = loading && !opening && (refreshPending || projects.length > 0);
  const initialLoad = loading && !refreshing && !opening;
  const refreshed = !loading && !error && action === 'refresh';
  const status = opening ? 'Opening experience…'
    : refreshing ? 'Refreshing experiences…'
    : initialLoad ? 'Loading experiences…'
    : refreshed ? 'Experiences refreshed' : '';

  if (!panel.present) {
    return null;
  }

  return (
    <div
      ref={panel.rootRef}
      className={`auth-modal-backdrop explore-panel-backdrop panel-motion${panel.closing ? ' panel-is-exiting' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-hidden={panel.closing || undefined}
      aria-label="Explore published XR experiences"
      onClick={onClose}
    >
      <div className="auth-modal-card explore-panel" onClick={(event) => event.stopPropagation()}>
        <div className="auth-modal-header explore-panel-header">
          <div className="auth-modal-heading">
            <h2>Explore XR Experiences</h2>
            <p className="auth-modal-copy">
              Discover published immersive learning experiences from the Udēēsa community.
            </p>
          </div>
          <div className="auth-modal-actions-inline panel-header-actions">
            <button
              ref={refreshButton}
              type="button"
              className="profile-icon-action explore-refresh"
              aria-label="Refresh published experiences"
              title="Refresh published experiences"
              data-state={refreshed ? 'done' : loading && !opening ? 'loading' : undefined}
              disabled={opening}
              aria-disabled={refreshPending || opening}
              onClick={refresh}
            >
              {refreshed ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m4 12 5 5L20 6" />
                </svg>
              ) : <RefreshIcon aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="profile-icon-action"
              aria-label="Close Explore"
              title="Close Explore"
              onClick={onClose}
            >
              <CloseIcon aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="explore-load-status">
          <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{status}</span>
          {isOpen && !error && !initialLoad && <ExploreParticleBar active={refreshing || opening} compact />}
          {error && (
            <div className="explore-retry" role="alert">
              <span>{error} {projects.length ? 'Select the experience again to retry.' : 'Featured experiences are still available.'}</span>
              {!projects.length && <button type="button" onClick={() => {
                refreshButton.current?.focus({ preventScroll: true });
                refresh();
              }}>Retry feed</button>}
            </div>
          )}
        </div>

        <div className="panel-scroll-content explore-panel-scroll" role="region" aria-label="Explore experiences" aria-busy={loading} data-searched={search !== null || undefined} tabIndex={0}>
          <div>
            <div className="explore-panel-toolbar">
              <label className="explore-search-field">
                <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" aria-hidden="true">
                  <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" />
                </svg>
                <span className="sr-only">Search published XR experiences</span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search experiences"
                />
              </label>
              <span className="explore-result-count">{totalVisibleExperiences} {totalVisibleExperiences === 1 ? 'experience' : 'experiences'}</span>
            </div>

            {isOpen && !error && !refreshing && !opening && <ExploreParticleBar active={initialLoad} />}
          </div>

          {!loading && !error && totalVisibleExperiences === 0 ? (
            <div className="explore-empty-state">
              <h3>
                {projects.length === 0 && featuredExperiences.length === 0
                  ? 'No featured or published experiences yet.'
                  : 'No experiences match that search.'}
              </h3>
              <p>
                {projects.length === 0 && featuredExperiences.length === 0
                  ? 'Featured experiences and published community projects will appear here as they become available.'
                  : 'Try a different title, creator name, or organization.'}
              </p>
            </div>
          ) : null}

          {filteredFeaturedExperiences.length > 0 && (
            <section>
              <h3 className="explore-grid-heading"><SparklesIcon aria-hidden="true" />Featured Experiences</h3>
              <div className="explore-cards featured-experience-grid" role="list">
                {filteredFeaturedExperiences.map((experience, index) => (
                  <ExperienceCard
                    key={experience.id}
                    index={index}
                    title={experience.title}
                    audience={getExternalAudienceLabel(experience)}
                    preview={<ExternalExperienceCardMedia experience={experience} audienceLabel={getExternalAudienceLabel(experience)} />}
                    onOpen={() => onOpenExternalExperience(experience)}
                  >
                    <div className="explore-card-byline">
                      {[experience.organization || 'Featured external experience', experience.location].filter(Boolean).join(' · ')}
                    </div>
                    <p>{experience.description || 'View-only immersive experience hosted outside the Udēēsa editor.'}</p>
                    <div className="explore-card-topics">{experience.tags?.slice(0, 2).join(' · ')}</div>
                  </ExperienceCard>
                ))}
              </div>
            </section>
          )}

          {filteredProjects.length > 0 && (
            <section>
              <h3 className="explore-grid-heading"><CompassIcon aria-hidden="true" />Published Community Experiences</h3>
              <div className="explore-cards explore-project-grid" role="list">
                {filteredProjects.map((project, index) => {
                  const creatorLabel = getCreatorLabel(project);
                  const creatorAvatarUrl = project.creator_profile?.avatar_url?.trim();

                  return (
                    <ExperienceCard
                      key={project.id}
                      index={index}
                      title={project.title || 'Untitled Project'}
                      preview={<CommunityProjectPreview project={project} />}
                      disabled={opening}
                      onOpen={() => {
                        setAction('open');
                        onOpenProject(project);
                      }}
                    >
                      <div className="explore-project-creator">
                        {creatorAvatarUrl ? (
                          <img src={creatorAvatarUrl} alt={`${creatorLabel} avatar`} className="explore-project-avatar" loading="lazy" decoding="async" />
                        ) : (
                          <div className="explore-project-avatar explore-project-avatar-fallback" aria-hidden="true">
                            {getInitials(creatorLabel)}
                          </div>
                        )}
                        <div className="explore-project-creator-copy">
                          <strong>{creatorLabel}</strong>
                          <span>{project.creator_profile?.organization?.trim() || 'Published community experience'}</span>
                        </div>
                      </div>
                      <div className="explore-card-topics">Native Udēēsa project · Updated {formatUpdatedDate(project.updated_at)}</div>
                    </ExperienceCard>
                  );
                })}
              </div>
            </section>
          )}

          {!loading && !error && projects.length === 0 && !searchQuery.trim() && featuredExperiences.length > 0 && (
            <div className="explore-empty-state">
              <h3>No published community experiences yet.</h3>
              <p>Published Udēēsa projects will appear here once creators share them.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ExploreProjectsPanel;
