{
  description = "HostDash static service dashboards for fleet hosts";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
        "x86_64-darwin"
      ];

      forAllSystems = nixpkgs.lib.genAttrs supportedSystems;

      mkDashboardPackage =
        pkgs:
        {
          host,
          metaDescription,
        }:
        let
          pname = "hostdash-${host}";
        in
        pkgs.stdenvNoCC.mkDerivation {
          inherit pname;
          src = ./.;
          version = "0.1.0";

          dontConfigure = true;
          dontBuild = true;

          installPhase = ''
            runHook preInstall
            install -d "$out/share/${pname}"
            cp -R public/. "$out/share/${pname}/"
            cp "hosts/${host}/config.js" "$out/share/${pname}/config.js"
            if [ -f "hosts/${host}/manifest.json" ]; then
              cp "hosts/${host}/manifest.json" "$out/share/${pname}/manifest.json"
            fi
            runHook postInstall
          '';

          # HOSTD-81: version the config URL by its content. Store files carry a 1970
          # mtime, so a browser that cached config.js heuristically keeps it "fresh"
          # forever; a new URL is fetched on the next normal reload of index.html.
          #
          # HOSTD-83: stamped in a phase of its own after every standard phase, so the
          # hash is of the config.js that is actually served. A consumer override that
          # rewrites config.js (nixcfg does for hsb0) in postInstall, postFixup or a
          # replaced installPhase runs before it. Hashing inside installPhase missed
          # those, so a change to the override alone left the URL, and the cache, as is.
          postPhases = [ "hostdashStampConfigPhase" ];
          hostdashStampConfigPhase = ''
            cfgHash="$(sha256sum "$out/share/${pname}/config.js" | cut -c1-16)"
            substituteInPlace "$out/share/${pname}/index.html" \
              --replace-fail '<script src="./config.js"></script>' \
              "<script src=\"./config.js?v=$cfgHash\"></script>"
          '';

          meta = {
            description = metaDescription;
            platforms = supportedSystems;
          };
        };
    in
    {
      packages = forAllSystems (
        system:
        let
          pkgs = import nixpkgs { inherit system; };
          hsb1 = mkDashboardPackage pkgs {
            host = "hsb1";
            metaDescription = "HostDash service dashboard for hsb1";
          };
          hsb0 = mkDashboardPackage pkgs {
            host = "hsb0";
            metaDescription = "HostDash service dashboard for hsb0";
          };
          hsb8 = mkDashboardPackage pkgs {
            host = "hsb8";
            metaDescription = "HostDash service dashboard for hsb8";
          };
          hsb9 = mkDashboardPackage pkgs {
            host = "hsb9";
            metaDescription = "HostDash service dashboard for hsb9";
          };
          csb0 = mkDashboardPackage pkgs {
            host = "csb0";
            metaDescription = "HostDash service dashboard for csb0";
          };
          csb1 = mkDashboardPackage pkgs {
            host = "csb1";
            metaDescription = "HostDash service dashboard for csb1";
          };
          # Standalone offline command. No runtime or fleet dependency in the
          # web root. The evidence code comes from this immutable package, not
          # the board directory supplied by a caller.
          exporter = pkgs.runCommand "hostdash-export-services" { } ''
            install -Dm644 ${./scripts/export-services.mjs} "$out/lib/scripts/export-services.mjs"
            install -Dm644 ${./scripts/page-source.mjs} "$out/lib/scripts/page-source.mjs"
            install -Dm644 ${./public/index.html} "$out/lib/public/index.html"
            mkdir -p "$out/bin"
            cat > "$out/bin/hostdash-export-services" <<EOF
            #!${pkgs.runtimeShell}
            exec ${pkgs.nodejs}/bin/node "$out/lib/scripts/export-services.mjs" "\$@"
            EOF
            chmod +x "$out/bin/hostdash-export-services"
          '';
        in
        {
          inherit
            csb0
            csb1
            hsb0
            hsb1
            hsb8
            hsb9
            exporter
            ;
          default = hsb1;
        }
      );
    };
}
