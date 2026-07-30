import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

export const THEME_NAME = "output-clarity";
const THEME_FILE_NAME = `${THEME_NAME}.json`;
const OWNERSHIP_FILE_NAME = `.${THEME_NAME}.owner`;
const OWNER = "omp-output-clarity";
const THEME_URL = new URL(`./themes/${THEME_FILE_NAME}`, import.meta.url);

type ThemeInstallStatus = "installed" | "updated" | "unchanged";

type ThemeOwnership = {
	owner: typeof OWNER;
	sha256: string;
};

type InstallThemeOptions = {
	agentDir: string;
	themeText: string;
	validateTheme?: (stagedThemeName: string) => Promise<boolean>;
};

export type ThemeInstallResult = {
	status: ThemeInstallStatus;
	themePath: string;
};

function hasCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

async function readOptional(path: string): Promise<Buffer | undefined> {
	try {
		return await readFile(path);
	} catch (error) {
		if (hasCode(error, "ENOENT")) return undefined;
		throw error;
	}
}

function sha256(content: string | Uint8Array): string {
	return createHash("sha256").update(content).digest("hex");
}

function validateThemeEnvelope(themeText: string): void {
	let parsed: unknown;
	try {
		parsed = JSON.parse(themeText);
	} catch (error) {
		throw new Error(`内置主题不是有效 JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!parsed || typeof parsed !== "object" || !("name" in parsed) || parsed.name !== THEME_NAME) {
		throw new Error(`内置主题名称必须是 ${THEME_NAME}`);
	}
	if (!("colors" in parsed)) {
		throw new Error("内置主题缺少 colors 对象");
	}
	const colors = parsed.colors;
	if (!colors || typeof colors !== "object" || Array.isArray(colors)) {
		throw new Error("内置主题缺少 colors 对象");
	}
}

function parseOwnership(content: Buffer | undefined): ThemeOwnership | undefined {
	if (!content) return undefined;
	try {
		const parsed: unknown = JSON.parse(content.toString());
		if (!parsed || typeof parsed !== "object" || !("owner" in parsed) || parsed.owner !== OWNER) return undefined;
		if (!("sha256" in parsed) || typeof parsed.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(parsed.sha256)) {
			return undefined;
		}
		return { owner: OWNER, sha256: parsed.sha256 };
	} catch {
		return undefined;
	}
}

async function writeExclusive(path: string, content: string | Uint8Array): Promise<void> {
	const handle = await open(path, "wx", 0o600);
	try {
		await handle.writeFile(content);
		await handle.sync();
	} finally {
		await handle.close();
	}
}

async function writeAtomically(path: string, content: string | Uint8Array): Promise<void> {
	const tempPath = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
	let committed = false;
	try {
		await writeExclusive(tempPath, content);
		await rename(tempPath, path);
		committed = true;
	} finally {
		if (!committed) await rm(tempPath, { force: true }).catch(() => {});
	}
}

function sameContent(left: Buffer | undefined, right: Buffer | undefined): boolean {
	if (!left || !right) return left === right;
	return left.equals(right);
}

function ownershipText(digest: string): string {
	return `${JSON.stringify({ owner: OWNER, sha256: digest }, null, 2)}\n`;
}

async function restoreTheme(themePath: string, previous: Buffer | undefined): Promise<void> {
	if (previous) {
		await writeAtomically(themePath, previous);
		return;
	}
	await unlink(themePath);
}

export async function installThemeFile(options: InstallThemeOptions): Promise<ThemeInstallResult> {
	validateThemeEnvelope(options.themeText);

	const themeDir = join(options.agentDir, "themes");
	const themePath = join(themeDir, THEME_FILE_NAME);
	const ownershipPath = join(themeDir, OWNERSHIP_FILE_NAME);
	const nextContent = Buffer.from(options.themeText);
	const nextDigest = sha256(nextContent);
	await mkdir(themeDir, { recursive: true });

	const previous = await readOptional(themePath);
	const previousDigest = previous ? sha256(previous) : undefined;
	const ownership = parseOwnership(await readOptional(ownershipPath));

	if (previousDigest === nextDigest) {
		if (ownership?.sha256 !== nextDigest) {
			await writeAtomically(ownershipPath, ownershipText(nextDigest));
		}
		return { status: "unchanged", themePath };
	}
	if (previous && ownership?.sha256 !== previousDigest) {
		throw new Error(`检测到非本插件管理的同名主题，未覆盖: ${themePath}`);
	}

	const stagedThemeName = `.${THEME_NAME}.${process.pid}.${randomUUID()}`;
	const stagedPath = join(themeDir, `${stagedThemeName}.json`);
	let staged = true;
	try {
		await writeExclusive(stagedPath, nextContent);
		if (options.validateTheme && !(await options.validateTheme(stagedThemeName))) {
			throw new Error("内置主题未通过 OMP 主题校验");
		}

		const current = await readOptional(themePath);
		if (!sameContent(current, previous)) {
			throw new Error(`安装期间同名主题已被修改，未覆盖: ${themePath}`);
		}

		await rename(stagedPath, themePath);
		staged = false;
		try {
			await writeAtomically(ownershipPath, ownershipText(nextDigest));
		} catch (error) {
			try {
				await restoreTheme(themePath, previous);
			} catch (rollbackError) {
				throw new AggregateError([error, rollbackError], "主题所有权记录失败，且无法恢复原主题");
			}
			throw error;
		}

		return { status: previous ? "updated" : "installed", themePath };
	} finally {
		if (staged) await rm(stagedPath, { force: true }).catch(() => {});
	}
}

function installedMessage(status: ThemeInstallStatus): string {
	if (status === "updated") return "已更新并启用 output-clarity 主题。";
	if (status === "unchanged") return "output-clarity 主题已是最新版本并已启用。";
	return "已安装并启用 output-clarity 主题。";
}

export function installThemeCommand(pi: ExtensionAPI): void {
	pi.registerCommand("output-clarity-theme", {
		description: "安全安装并启用可选的 output-clarity 高对比主题",
		handler: async (_args, ctx: ExtensionContext) => {
			try {
				const result = await installThemeFile({
					agentDir: pi.pi.getAgentDir(),
					themeText: await Bun.file(THEME_URL).text(),
					validateTheme: ctx.hasUI
						? async stagedThemeName => (await ctx.ui.getTheme(stagedThemeName)) !== undefined
						: undefined,
				});
				if (!ctx.hasUI) return;

				const activation = await ctx.ui.setTheme(THEME_NAME);
				if (!activation.success) {
					ctx.ui.notify(`主题已安装，但无法启用: ${activation.error ?? "未知错误"}`, "warning");
					return;
				}
				ctx.ui.notify(
					`${installedMessage(result.status)} 要持久使用，请运行: omp config set theme.dark ${THEME_NAME}`,
					"info",
				);
			} catch (error) {
				if (!ctx.hasUI) throw error;
				ctx.ui.notify(`主题安装失败: ${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});
}
