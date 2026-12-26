import { useEffect, useState } from 'react';
import type { ExternalFeaturedExperience } from '../types/externalExperience';
import { resolveExplorePreviewUrl } from '../utils/explorePreview';

type ExternalExperienceCardMediaProps = {
  experience: ExternalFeaturedExperience;
  audienceLabel: string;
};

function ExternalExperienceCardMedia({
  experience,
  audienceLabel
}: ExternalExperienceCardMediaProps) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);

  useEffect(() => {
    setThumbnailFailed(false);
  }, [experience.id, experience.thumbnailUrl]);

  const thumbnail = resolveExplorePreviewUrl(experience.thumbnailUrl);

  if (thumbnail && !thumbnailFailed) {
    return (
      <img
        src={thumbnail}
        alt={`${experience.title} thumbnail`}
        className="external-experience-card-thumbnail"
        loading="lazy"
        decoding="async"
        onError={() => setThumbnailFailed(true)}
      />
    );
  }

  return (
    <div className="external-experience-fallback" aria-hidden="true">
      <span>Featured</span>
      <strong>{audienceLabel}</strong>
    </div>
  );
}

export default ExternalExperienceCardMedia;
