import * as vscode from 'vscode';
import {
    analyze,
    constructorAt,
    constructorInClass,
    ConstructorInfo,
    Insertion,
    missingGetters,
    planGetters,
    propertyAt,
} from './core';

const GENERATE_KIND = vscode.CodeActionKind.Refactor.append('generate');

function edit(document: vscode.TextDocument, insertions: readonly Insertion[]): vscode.WorkspaceEdit {
    const workspaceEdit = new vscode.WorkspaceEdit();
    for (const insertion of insertions) {
        workspaceEdit.insert(document.uri, document.positionAt(insertion.offset), insertion.text);
    }
    return workspaceEdit;
}

function action(
    title: string,
    document: vscode.TextDocument,
    text: string,
    constructor: ConstructorInfo,
    names?: readonly string[],
): vscode.CodeAction {
    const codeAction = new vscode.CodeAction(title, GENERATE_KIND);
    codeAction.edit = edit(document, planGetters(text, constructor, names));
    return codeAction;
}

class GetterActionProvider implements vscode.CodeActionProvider {
    public static readonly providedCodeActionKinds = [GENERATE_KIND];

    public provideCodeActions(document: vscode.TextDocument, range: vscode.Range): vscode.CodeAction[] {
        const text = document.getText();
        const offset = document.offsetAt(range.start);
        const constructor = constructorAt(analyze(text), offset);
        if (constructor === null) {
            return [];
        }

        const missing = missingGetters(text, constructor);
        if (missing.length === 0) {
            return [];
        }

        const actions: vscode.CodeAction[] = [];
        const property = propertyAt(constructor, offset);

        if (property !== null && missing.some((candidate) => candidate.name === property.name)) {
            const single = action(`Generate getter for $${property.name}`, document, text, constructor, [property.name]);
            single.isPreferred = true;
            actions.push(single);
        }

        if (missing.length > 1 || property === null) {
            actions.push(action(
                `Generate getters for all constructor properties (${missing.length})`,
                document,
                text,
                constructor,
            ));
        }

        return actions;
    }
}

async function generateAll(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined || editor.document.languageId !== 'php') {
        return;
    }

    const text = editor.document.getText();
    const constructor = constructorInClass(analyze(text), editor.document.offsetAt(editor.selection.active));
    if (constructor === null) {
        void vscode.window.showInformationMessage('No constructor found in this file.');
        return;
    }

    const insertions = planGetters(text, constructor);
    if (insertions.length === 0) {
        void vscode.window.showInformationMessage('All constructor properties already have getters.');
        return;
    }

    await vscode.workspace.applyEdit(edit(editor.document, insertions));
}

export function activate(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider({ language: 'php' }, new GetterActionProvider(), {
            providedCodeActionKinds: GetterActionProvider.providedCodeActionKinds,
        }),
        vscode.commands.registerCommand('phpPromotedGetters.generateAll', generateAll),
    );
}

export function deactivate(): void {}
