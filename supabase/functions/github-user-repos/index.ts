import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { githubFetch, GitHubApiError } from '../_shared/github.ts';
import { resolveUserGitHubIdentity } from '../_shared/repo-inspector.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';

interface GitHubUserRepo {
  id: number;
  name: string;
  full_name: string;
  description: string | null;
  html_url: string;
  language: string | null;
  stargazers_count: number;
  fork: boolean;
  archived: boolean;
  private: boolean;
  updated_at: string;
  owner: { login: string };
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean };
}

Deno.serve(async (req) => {
  const corsRes = handleCors(req);
  if (corsRes) return corsRes;

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return errorResponse(req, 'UNAUTHORIZED', 'Sign in with GitHub to view your repositories.', 401);
    }

    // Strictly use userToken (never server fallback token) so users only see their own GitHub repos
    const { userToken, githubLogin } = await resolveUserGitHubIdentity(user.id);
    if (!userToken) {
      return errorResponse(
        req,
        'GITHUB_NOT_CONNECTED',
        'No active GitHub session token found. Please reconnect your GitHub account.',
        401,
      );
    }

    const res = await githubFetch<GitHubUserRepo[]>(
      '/user/repos?visibility=public&affiliation=owner,collaborator,organization_member&sort=updated&per_page=80',
      { token: userToken },
    );

    const repos = (res.data || [])
      .filter((r) => !r.private && !r.archived)
      .filter(
        (r) =>
          (githubLogin && r.owner.login.toLowerCase() === githubLogin.toLowerCase()) ||
          r.permissions?.admin ||
          r.permissions?.maintain ||
          r.permissions?.push,
      )
      .map((r) => ({
        github_repository_id: r.id,
        owner: r.owner.login,
        name: r.name,
        full_name: r.full_name,
        description: r.description,
        github_url: r.html_url,
        primary_language: r.language,
        star_count: r.stargazers_count,
        is_fork: r.fork,
        updated_at: r.updated_at,
        permission_role: r.owner.login.toLowerCase() === githubLogin?.toLowerCase() ? 'owner' : 'maintainer',
      }));

    return jsonResponse(req, { repos });
  } catch (err) {
    if (err instanceof GitHubApiError) {
      return errorResponse(req, err.code, err.message, err.status);
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
