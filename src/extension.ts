import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

interface I18nConfig {
	[key: string]: string | any; // locale -> file path 或包含 languages 数组的对象
	languages?: Array<{
		type: string;
		path: string;
	}>;
}

/**
 * 从 i18n/config.json 读取配置文件
 */
function loadI18nConfig(workspaceFolder: vscode.WorkspaceFolder): I18nConfig | null {
	const configPath = path.join(workspaceFolder.uri.fsPath, 'i18n', 'config.json');
	
	try {
		if (fs.existsSync(configPath)) {
			const content = fs.readFileSync(configPath, 'utf-8');
			return JSON.parse(content) as I18nConfig;
		}
	} catch (error) {
		console.error('Failed to load i18n config:', error);
	}
	
	return null;
}

/**
 * 从配置中获取语言文件路径映射
 */
function getLocaleMapping(config: I18nConfig): Record<string, string> {
	const localeMapping: Record<string, string> = {};
	
	// 支持新的 languages 数组格式
	if (config && Array.isArray(config.languages)) {
		for (const lang of config.languages) {
			if (lang.type && lang.path) {
				// 支持根据 type 查找
				localeMapping[lang.type.toLowerCase()] = lang.path;
			}
		}
	}
		
	return localeMapping;
}

/**
 * 读取指定语言的文件并返回 JSON 对象
 */
function loadLocaleFile(workspaceFolder: vscode.WorkspaceFolder, localePath: string): Record<string, any> | null {
	const fullPath = path.isAbsolute(localePath) 
		? localePath 
		: path.join(workspaceFolder.uri.fsPath, localePath);
	
	try {
		if (fs.existsSync(fullPath)) {
			const content = fs.readFileSync(fullPath, 'utf-8');
			return JSON.parse(content);
		}
	} catch (error) {
		console.error(`Failed to load locale file ${fullPath}:`, error);
	}
	
	return null;
}

/**
 * 从嵌套对象中获取指定 key 的值
 */
function getNestedValue(obj: any, key: string): string | null {
	return obj[key];
}

// 缓存中文 JSON 内容，按 workspace 路径作为 key
const chineseJsonCache = new Map<string, Record<string, any>>();

/**
 * 初始化并缓存中文 JSON 内容
 */
function initializeChineseJsonCache(workspaceFolder: vscode.WorkspaceFolder): void {
	const config = loadI18nConfig(workspaceFolder);
	if (!config) {
		return;
	}
	
	const localeMapping = getLocaleMapping(config);
	const chinesejsonPath = localeMapping.chinese;
	
	if (!chinesejsonPath) {
		return;
	}
	
	const fullPath = path.isAbsolute(chinesejsonPath) 
		? chinesejsonPath 
		: path.join(workspaceFolder.uri.fsPath, chinesejsonPath);
	
	const localeData = loadLocaleFile(workspaceFolder, chinesejsonPath);
	if (localeData) {
		chineseJsonCache.set(workspaceFolder.uri.fsPath, localeData);
		console.log(`Cached Chinese JSON for workspace: ${workspaceFolder.uri.fsPath}`);
	}
}

/**
 * 从缓存的中文 JSON 中查找对应的文案
 */
function findChineseText(workspaceFolder: vscode.WorkspaceFolder, key: string): string | null {
	const cachedData = chineseJsonCache.get(workspaceFolder.uri.fsPath);
	
	if (cachedData) {
		return getNestedValue(cachedData, key);
	}
	
	// 如果缓存中没有，尝试初始化
	initializeChineseJsonCache(workspaceFolder);
	const updatedCache = chineseJsonCache.get(workspaceFolder.uri.fsPath);
	
	if (updatedCache) {
		return getNestedValue(updatedCache, key);
	}
	
	return null;
}

/**
 * 提取 intl.get('xxx') 中的 key
 */
function extractIntlKey(text: string, position: vscode.Position): string | null {
	const line = text.split('\n')[position.line];
	if (!line) {
		return null;
	}
	
	// 匹配 intl.get('xxx') 或 intl.get("xxx") 模式
	// 支持单引号和双引号，以及可能的空格
	const regex = /intl\.get\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
	let match;
	
	while ((match = regex.exec(line)) !== null) {
		const start = match.index;
		const end = start + match[0].length;
		
		// 检查鼠标位置是否在这个匹配范围内
		const matchStart = new vscode.Position(position.line, start);
		const matchEnd = new vscode.Position(position.line, end);
		const range = new vscode.Range(matchStart, matchEnd);
		
		if (range.contains(position)) {
			return match[1]; // 返回 key
		}
	}
	
	return null;
}

/**
 * Hover Provider 实现
 */
class IntlHoverProvider implements vscode.HoverProvider {
	provideHover(
		document: vscode.TextDocument,
		position: vscode.Position,
		_token: vscode.CancellationToken
	): vscode.ProviderResult<vscode.Hover> {
		try {
			const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
			if (!workspaceFolder) {
				return null;
			}
			
			const text = document.getText();
			const key = extractIntlKey(text, position);
			
			if (!key) {
				return null;
			}
			
			const chineseText = findChineseText(workspaceFolder, key);
			
			console.log('IntlHoverProvider chineseText', chineseText);

			if (chineseText) {
				const markdown = new vscode.MarkdownString();
				markdown.appendMarkdown(`**中文:** ${chineseText}`);

				// 获取匹配的范围用于高亮
				try {
					const line = document.lineAt(position.line);
					const regex = /intl\.get\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
					let match;
					let hoverRange: vscode.Range | undefined;
					
					while ((match = regex.exec(line.text)) !== null) {
						if (match[1] === key) {
							const start = match.index;
							const end = start + match[0].length;
							hoverRange = new vscode.Range(
								new vscode.Position(position.line, start),
								new vscode.Position(position.line, end)
							);
							break;
						}
					}
					
					return new vscode.Hover(markdown, hoverRange);
				} catch (error) {
					// 如果获取行信息失败，仍然返回 hover，只是没有范围
					return new vscode.Hover(markdown);
				}
			}
			
			return null;
		} catch (error) {
			// 静默处理所有错误，避免影响用户体验
			console.error('Error in IntlHoverProvider:', error);
			return null;
		}
	}
}

export function activate(context: vscode.ExtensionContext) {
	try {
		console.log('Intl Hover Provider extension is now active!');
		
		// 初始化所有工作区的中文 JSON 缓存
		if (vscode.workspace.workspaceFolders) {
			for (const folder of vscode.workspace.workspaceFolders) {
				initializeChineseJsonCache(folder);
			}
		}
		
		// 监听工作区文件夹变化
		const workspaceWatcher = vscode.workspace.onDidChangeWorkspaceFolders((event) => {
			// 添加新工作区时初始化缓存
			for (const folder of event.added) {
				initializeChineseJsonCache(folder);
			}
			// 移除工作区时清理缓存
			for (const folder of event.removed) {
				chineseJsonCache.delete(folder.uri.fsPath);
			}
		});
		
		// 监听配置文件变化，重新加载缓存
		const configWatcher = vscode.workspace.createFileSystemWatcher('**/i18n/config.json');
		const configChangeHandler = () => {
			// 配置文件变化时，重新初始化所有工作区的缓存
			if (vscode.workspace.workspaceFolders) {
				chineseJsonCache.clear();
				for (const folder of vscode.workspace.workspaceFolders) {
					initializeChineseJsonCache(folder);
				}
			}
		};
		configWatcher.onDidChange(configChangeHandler);
		configWatcher.onDidCreate(configChangeHandler);
		
		// 监听中文 JSON 文件变化，更新缓存
		const chineseJsonWatcher = vscode.workspace.createFileSystemWatcher('**/i18n/**/*.json');
		const jsonChangeHandler = (uri: vscode.Uri) => {
			// 找到对应的工作区并更新缓存
			const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
			if (workspaceFolder) {
				initializeChineseJsonCache(workspaceFolder);
			}
		};
		chineseJsonWatcher.onDidChange(jsonChangeHandler);
		chineseJsonWatcher.onDidCreate(jsonChangeHandler);
		
		// 注册 Hover Provider，支持多种文件类型
		const hoverProvider = vscode.languages.registerHoverProvider(
			[
				{ scheme: 'file', language: 'javascript' },
				{ scheme: 'file', language: 'typescript' },
				{ scheme: 'file', language: 'javascriptreact' },
				{ scheme: 'file', language: 'typescriptreact' },
				{ scheme: 'file' } // 也支持其他文件类型
			],
			new IntlHoverProvider()
		);
		
		context.subscriptions.push(
			hoverProvider,
			workspaceWatcher,
			configWatcher,
			chineseJsonWatcher
		);
	} catch (error) {
		console.error('Failed to activate Intl Hover Provider extension:', error);
	}
}

export function deactivate() {}
