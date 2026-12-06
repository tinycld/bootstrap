import * as fs from 'node:fs'
import * as path from 'node:path'

// Feature members are dirs with a package.json and a manifest.ts, either
// directly under the workspace root or one level down inside a dir that is not
// itself a member (`<parent>/ui`). core is the member whose package.json name
// is "@tinycld/core" (it has no manifest.ts); it is nested inside the app
// shell at `tinycld/core/`, so it is looked up there when the top-level scan
// does not find it. Members without a manifest.ts are excluded (this includes
// the app shell).
//
// TINYCLD_WS_ROOT overrides the workspace root for tests that scan a fake tree.
// It is resolved at call time (not module load) so that tests can set it in
// beforeEach after the module is already imported.
const CORE_NAME = '@tinycld/core'

let cached: string[] | null = null

/**
 * Returns the package names linked into the app, core first then features
 * sorted by name. Core is the member named "@tinycld/core" (no manifest.ts);
 * feature members are dirs containing a manifest.ts with a named package.json.
 * The app shell is excluded. Cached per process; reset with resetPackagesCache().
 */
export function getPackages(): string[] {
    if (cached) return cached

    const wsRoot = process.env.TINYCLD_WS_ROOT
        ? path.resolve(process.env.TINYCLD_WS_ROOT)
        : path.resolve(import.meta.dirname)

    let core: string | null = null
    const features: string[] = []

    if (fs.existsSync(wsRoot)) {
        for (const entry of fs.readdirSync(wsRoot)) {
            const dir = path.join(wsRoot, entry)
            if (!isDir(dir)) continue
            const pkgJsonPath = path.join(dir, 'package.json')
            if (!fs.existsSync(pkgJsonPath)) continue
            let name: unknown
            try {
                name = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')).name
            } catch {
                continue // unreadable package.json
            }
            if (typeof name !== 'string' || name.length === 0) continue
            if (name === CORE_NAME) {
                core = name
                continue
            }
            if (hasManifest(dir)) features.push(name)
        }

        // A member may also be nested one level down, inside a dir that is not
        // itself a member — a `<parent>/ui` whose parent ships Go only and
        // stays out of the workspace, but whose client surface has to be a
        // package the generator sees, while it stays in the parent's repo.
        // One level only: deep enough for this shape, shallow enough not to
        // walk the tree.
        for (const entry of fs.readdirSync(wsRoot)) {
            const parent = path.join(wsRoot, entry)
            if (entry === 'node_modules' || entry.startsWith('.')) continue
            if (!isDir(parent) || hasManifest(parent)) continue
            for (const nested of readdirSafe(parent)) {
                const dir = path.join(parent, nested)
                if (nested === 'node_modules' || nested.startsWith('.')) continue
                if (!isDir(dir) || !hasManifest(dir)) continue
                const name = readPackageName(dir)
                if (name && name !== CORE_NAME) features.push(name)
            }
        }

        // @tinycld/core moved INSIDE the app shell (at <appDir>/core/); the
        // top-level scan above won't see it. Look for it explicitly so it is
        // still listed first. The app dir is normally <wsRoot>/tinycld, but EAS
        // cloud builds clone the shell into a dir named 'build' and export
        // TINYCLD_APP_DIR (absolute path) — honor it to match scripts/paths.ts.
        if (!core) {
            const appDir = process.env.TINYCLD_APP_DIR
                ? path.resolve(process.env.TINYCLD_APP_DIR)
                : path.join(wsRoot, 'tinycld')
            const nestedCorePkg = path.join(appDir, 'core', 'package.json')
            try {
                const name = JSON.parse(fs.readFileSync(nestedCorePkg, 'utf8')).name
                if (name === CORE_NAME) core = name
            } catch {
                // no nested core present — fine for feature-only test trees
            }
        }
    }

    features.sort()
    cached = core ? [core, ...features] : features
    return cached
}

// Test-only: clear the per-process cache so a fresh TINYCLD_WS_ROOT is read.
export function resetPackagesCache(): void {
    cached = null
}

function readdirSafe(dir: string): string[] {
    try {
        return fs.readdirSync(dir)
    } catch {
        return []
    }
}

function readPackageName(dir: string): string | null {
    try {
        const name = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name
        return typeof name === 'string' && name.length > 0 ? name : null
    } catch {
        return null
    }
}

function hasManifest(dir: string): boolean {
    return (
        fs.existsSync(path.join(dir, 'manifest.ts')) || fs.existsSync(path.join(dir, 'manifest.js'))
    )
}

function isDir(p: string): boolean {
    try {
        return fs.statSync(p).isDirectory()
    } catch {
        return false
    }
}
