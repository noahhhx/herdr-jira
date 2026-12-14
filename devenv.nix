{ pkgs, ... }:

{
  # Node for npm, esbuild and tsc. Versions of those come from package-lock.json.
  languages.javascript = {
    enable = true;
    npm.enable = true;
    npm.install.enable = true;
  };

  # jq: scripts/dev-load parses herdr-app JSON.
  packages = [ pkgs.jq ];

  enterTest = ''
    npm run build
    npm test
  '';
}
