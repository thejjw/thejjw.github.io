import { useCallback, useEffect, useState } from 'react';
import axios, { AxiosError } from 'axios';
import { formatDistance } from 'date-fns';
import {
  CustomError,
  GENERIC_ERROR,
  INVALID_CONFIG_ERROR,
  INVALID_GITHUB_USERNAME_ERROR,
  setTooManyRequestError,
} from '../constants/errors';
import '../assets/index.css';
import { getInitialTheme, getSanitizedConfig, setupHotjar } from '../utils';
import { SanitizedConfig } from '../interfaces/sanitized-config';
import ErrorPage from './error-page';
import { DEFAULT_THEMES } from '../constants/default-themes';
import ThemeChanger from './theme-changer';
import { BG_COLOR } from '../constants';
import AvatarCard from './avatar-card';
import { Profile } from '../interfaces/profile';
import DetailsCard from './details-card';
import SkillCard from './skill-card';
import ExperienceCard from './experience-card';
import EducationCard from './education-card';
import CertificationCard from './certification-card';
import { GithubProject } from '../interfaces/github-project';
import GithubProjectCard from './github-project-card';
import ExternalProjectCard from './external-project-card';
import BlogCard from './blog-card';
import Footer from './footer';
import PublicationCard from './publication-card';

/**
 * Renders the GitProfile component.
 *
 * @param {Object} config - the configuration object
 * @return {JSX.Element} the rendered GitProfile component
 */
const GitProfile = ({ config }: { config: Config }) => {
  const [sanitizedConfig] = useState<SanitizedConfig | Record<string, never>>(
    getSanitizedConfig(config),
  );
  const [theme, setTheme] = useState<string>(DEFAULT_THEMES[0]);
  const [error, setError] = useState<CustomError | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [githubProjects, setGithubProjects] = useState<GithubProject[]>([]);
  const [agentLoaded, setAgentLoaded] = useState<boolean>(false);

  const [projectsFailed, setProjectsFailed] = useState(false);

  useEffect(() => {
    const syncAgent = () =>
      setAgentLoaded(
        new URLSearchParams(window.location.search).get('agent') === 'true',
      );
    syncAgent();
    window.addEventListener('popstate', syncAgent);
    return () => window.removeEventListener('popstate', syncAgent);
  }, []);

  useEffect(() => {
    if (!agentLoaded) return;

    // Removing a script doesn't cancel its download. Reuse an in-flight
    // request across rapid toggles rather than starting a second agent.
    const pending =
      document.querySelector<HTMLScriptElement>('#page-agent-script');
    const script = pending ?? document.createElement('script');
    const dispose = () => {
      const win = window as Window & { pageAgent?: { dispose?: () => void } };
      win.pageAgent?.dispose?.();
      delete win.pageAgent;
    };
    // The demo creates its instance on the next task, after the load event.
    // Keep the script discoverable until then, even across off/on toggles.
    script.dataset.enabled = 'true';
    script.onload = () => {
      window.setTimeout(() => {
        script.remove();
        if (script.dataset.enabled === 'false') dispose();
      }, 0);
    };
    script.onerror = () => script.remove();
    if (!pending) {
      script.id = 'page-agent-script';
      script.src =
        'https://cdn.jsdelivr.net/npm/page-agent@latest/dist/iife/page-agent.demo.js?lang=en-US';
      script.crossOrigin = 'anonymous';
      document.body.appendChild(script);
    }
    return () => {
      script.dataset.enabled = 'false';
      if (!script.isConnected) dispose();
    };
  }, [agentLoaded]);

  const handleToggleAgent = () => {
    const nextState = !agentLoaded;
    setAgentLoaded(nextState);

    // Sync URL search params without page reload
    const url = new URL(window.location.href);
    if (nextState) {
      url.searchParams.set('agent', 'true');
    } else {
      url.searchParams.delete('agent');
    }
    window.history.pushState({}, '', url.toString());
  };

  const getGithubProjects = useCallback(
    async (publicRepoCount: number): Promise<GithubProject[]> => {
      if (sanitizedConfig.projects.github.mode === 'automatic') {
        if (publicRepoCount === 0) {
          return [];
        }

        const excludeRepo =
          sanitizedConfig.projects.github.automatic.exclude.projects
            .map((project) => `+-repo:${project}`)
            .join('');

        const query = `user:${sanitizedConfig.github.username}+fork:${!sanitizedConfig.projects.github.automatic.exclude.forks}${excludeRepo}`;
        const url = `https://api.github.com/search/repositories?q=${query}&sort=${sanitizedConfig.projects.github.automatic.sortBy}&per_page=${sanitizedConfig.projects.github.automatic.limit}&type=Repositories`;

        const repoResponse = await axios.get(url, {
          headers: { 'Content-Type': 'application/vnd.github.v3+json' },
        });
        const repoData = repoResponse.data;

        return repoData.items;
      } else {
        if (sanitizedConfig.projects.github.manual.projects.length === 0) {
          return [];
        }
        const repos = sanitizedConfig.projects.github.manual.projects
          .map((project) => `+repo:${project}`)
          .join('');

        const url = `https://api.github.com/search/repositories?q=${repos}+fork:true&type=Repositories`;

        const repoResponse = await axios.get(url, {
          headers: { 'Content-Type': 'application/vnd.github.v3+json' },
        });
        const repoData = repoResponse.data;

        return repoData.items;
      }
    },
    [
      sanitizedConfig.github.username,
      sanitizedConfig.projects.github.mode,
      sanitizedConfig.projects.github.manual.projects,
      sanitizedConfig.projects.github.automatic.sortBy,
      sanitizedConfig.projects.github.automatic.limit,
      sanitizedConfig.projects.github.automatic.exclude.forks,
      sanitizedConfig.projects.github.automatic.exclude.projects,
    ],
  );

  const loadData = useCallback(async () => {
    try {
      setLoading(true);

      const response = await axios.get(
        `https://api.github.com/users/${sanitizedConfig.github.username}`,
      );
      const data = response.data;

      setProfile({
        avatar: data.avatar_url,
        name: 'Jaewoo Jeon', // previously data.name || ' ',
        bio: 'Software Engineer', // data.bio || '',
        location: data.location || '',
        company: data.company || '',
      });

      if (!sanitizedConfig.projects.github.display) {
        return;
      }

      try {
        setGithubProjects(await getGithubProjects(data.public_repos));
        setProjectsFailed(false);
      } catch {
        setProjectsFailed(true);
      }
    } catch (error) {
      handleError(error as AxiosError | Error);
    } finally {
      setLoading(false);
    }
  }, [
    sanitizedConfig.github.username,
    sanitizedConfig.projects.github.display,
    getGithubProjects,
  ]);

  useEffect(() => {
    if (Object.keys(sanitizedConfig).length === 0) {
      setError(INVALID_CONFIG_ERROR);
    } else {
      setError(null);
      setTheme(getInitialTheme(sanitizedConfig.themeConfig));
      setupHotjar(sanitizedConfig.hotjar);
      loadData();
    }
  }, [sanitizedConfig, loadData]);

  useEffect(() => {
    theme && document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const handleError = (error: AxiosError | Error): void => {
    console.error('Error:', error);

    const response = error instanceof AxiosError ? error.response : undefined;
    if (response?.status === 404) {
      setError(INVALID_GITHUB_USERNAME_ERROR);
    } else if (response?.status === 403 || response?.status === 429) {
      const reset = new Date(
        Number(response.headers['x-ratelimit-reset']) * 1000,
      );
      setError(
        setTooManyRequestError(
          reset.getTime() > Date.now()
            ? formatDistance(reset, new Date(), { addSuffix: true })
            : '',
        ),
      );
    } else {
      setError(GENERIC_ERROR);
    }
  };

  return (
    <div className="fade-in h-screen">
      {/* Floating Top-Right Toggle Button */}
      <button
        onClick={handleToggleAgent}
        data-tip="Uses Alibaba's page-agent. Do not use if you do not agree with their TOS."
        className={`fixed top-4 right-4 z-50 btn btn-sm gap-2 shadow-lg rounded-full tooltip tooltip-left ${
          agentLoaded ? 'btn-error btn-outline' : 'btn-primary'
        }`}
      >
        <span role="img" aria-label="robot">
          🤖
        </span>
        {agentLoaded ? 'Disable AI Agent' : 'Enable AI Agent'}
      </button>

      {error ? (
        <ErrorPage
          status={error.status}
          title={error.title}
          subTitle={error.subTitle}
        />
      ) : (
        <div className={`p-4 lg:p-10 min-h-full ${BG_COLOR}`}>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 rounded-box">
            <div className="col-span-1">
              <div className="grid grid-cols-1 gap-6">
                {!sanitizedConfig.themeConfig.disableSwitch && (
                  <ThemeChanger
                    theme={theme}
                    setTheme={setTheme}
                    loading={loading}
                    themeConfig={sanitizedConfig.themeConfig}
                  />
                )}
                <AvatarCard
                  profile={profile}
                  loading={loading}
                  avatarRing={sanitizedConfig.themeConfig.displayAvatarRing}
                  resumeFileUrl={sanitizedConfig.resume.fileUrl}
                />
                <DetailsCard
                  profile={profile}
                  loading={loading}
                  github={sanitizedConfig.github}
                  social={sanitizedConfig.social}
                />
                {sanitizedConfig.skills.length !== 0 && (
                  <SkillCard
                    loading={loading}
                    skills={sanitizedConfig.skills}
                  />
                )}
                {sanitizedConfig.experiences.length !== 0 && (
                  <ExperienceCard
                    loading={loading}
                    experiences={sanitizedConfig.experiences}
                  />
                )}
                {sanitizedConfig.certifications.length !== 0 && (
                  <CertificationCard
                    loading={loading}
                    certifications={sanitizedConfig.certifications}
                  />
                )}
                {sanitizedConfig.educations.length !== 0 && (
                  <EducationCard
                    loading={loading}
                    educations={sanitizedConfig.educations}
                  />
                )}
              </div>
            </div>
            <div className="lg:col-span-2 col-span-1">
              <div className="grid grid-cols-1 gap-6">
                {projectsFailed ? (
                  <p role="status">
                    GitHub projects are temporarily unavailable.
                  </p>
                ) : (
                  sanitizedConfig.projects.github.display && (
                    <GithubProjectCard
                      header={sanitizedConfig.projects.github.header}
                      limit={sanitizedConfig.projects.github.automatic.limit}
                      githubProjects={githubProjects}
                      loading={loading}
                      googleAnalyticsId={sanitizedConfig.googleAnalytics.id}
                    />
                  )
                )}
                {sanitizedConfig.publications.length !== 0 && (
                  <PublicationCard
                    loading={loading}
                    publications={sanitizedConfig.publications}
                  />
                )}
                {sanitizedConfig.projects.external.projects.length !== 0 && (
                  <ExternalProjectCard
                    loading={loading}
                    header={sanitizedConfig.projects.external.header}
                    externalProjects={
                      sanitizedConfig.projects.external.projects
                    }
                    googleAnalyticId={sanitizedConfig.googleAnalytics.id}
                  />
                )}
                {sanitizedConfig.blog.display && (
                  <BlogCard
                    loading={loading}
                    googleAnalyticsId={sanitizedConfig.googleAnalytics.id}
                    blog={sanitizedConfig.blog}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Local tools remain available while GitHub loads or is unavailable. */}
      {sanitizedConfig.footer && (
        <footer
          className={`p-4 footer ${BG_COLOR} text-base-content footer-center`}
        >
          <div className="card card-sm bg-base-100 shadow-sm">
            <Footer content={sanitizedConfig.footer} />
          </div>
        </footer>
      )}
    </div>
  );
};

export default GitProfile;
