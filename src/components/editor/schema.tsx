"use client";

import {
  BlockNoteSchema,
  createExtension,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
} from "@blocknote/core";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import { withMultiColumn } from "@blocknote/xl-multi-column";
import { getEditorBridge } from "./bridge";
import { bookmarkBlock, buttonBlock, embedBlock, equationBlock, syncedBlock, tocBlock } from "./blocks";
import { dbViewBlock } from "./DbViewBlock";

const quoteShortcuts = createExtension({
  key: "quote-block-shortcuts",
  keyboardShortcuts: {
    "Mod-Alt-q": ({ editor }) => {
      const block = editor.getTextCursorPosition().block;
      if (editor.schema.blockSchema[block.type]?.content !== "inline") return false;
      editor.updateBlock(block, { type: "quote" as never, props: {} });
      return true;
    },
  },
  inputRules: [
    {
      find: /^\p{Quotation_Mark}\s$/u,
      replace() {
        return { type: "quote", props: {} };
      },
    },
  ],
});

const toggleAngle = createExtension({
  key: "toggle-angle-input",
  inputRules: [
    {
      find: /^>\s$/,
      replace() {
        return { type: "toggleListItem", props: {} };
      },
    },
  ],
});

const quoteSpec = {
  ...defaultBlockSpecs.quote,
  extensions: [quoteShortcuts],
};

const toggleSpec = {
  ...defaultBlockSpecs.toggleListItem,
  extensions: [...(defaultBlockSpecs.toggleListItem.extensions || []), toggleAngle],
};

const calloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: {
      icon: { default: "💡" },
      textColor: { default: "default" },
      backgroundColor: { default: "yellow" },
    },
    content: "inline",
  },
  {
    toExternalHTML: (props) => (
      <blockquote><p>{props.block.props.icon || "💡"} <span ref={props.contentRef} /></p></blockquote>
    ),
    render: (props) => (
      <div className="nclone-callout" data-background-color={props.block.props.backgroundColor}>
        <span className="nclone-callout-icon" contentEditable={false} aria-hidden>
          {props.block.props.icon || "💡"}
        </span>
        <div className="nclone-callout-body" ref={props.contentRef} />
      </div>
    ),
  },
);

const pageRefBlock = createReactBlockSpec(
  {
    type: "pageRef",
    propSchema: {
      pageId: { default: "" },
      title: { default: "Senza titolo" },
      icon: { default: "📄" },
    },
    content: "none",
  },
  {
    toExternalHTML: (props) => <p><a href={`?p=${props.block.props.pageId}`}>{props.block.props.icon || "📄"} {props.block.props.title || "Senza titolo"}</a></p>,
    render: (props) => {
      const pageId = props.block.props.pageId;
      return (
        <button
          type="button"
          className="nclone-pageref"
          contentEditable={false}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (pageId) getEditorBridge(props.editor)?.navigate(pageId);
          }}
        >
          <span aria-hidden>{props.block.props.icon || "📄"}</span>
          <span>{props.block.props.title || "Senza titolo"}</span>
        </button>
      );
    },
  },
);

const mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      userId: { default: "" },
      user: { default: "" },
    },
    content: "none",
  },
  {
    toExternalHTML: (props) => <span>@{props.inlineContent.props.user || "qualcuno"}</span>,
    render: (props) => (
      <span className="nclone-mention" contentEditable={false}>
        @{props.inlineContent.props.user || "qualcuno"}
      </span>
    ),
  },
);

const pageLink = createReactInlineContentSpec(
  {
    type: "pageLink",
    propSchema: {
      pageId: { default: "" },
      title: { default: "Pagina" },
    },
    content: "none",
  },
  {
    toExternalHTML: (props) => <a href={`?p=${props.inlineContent.props.pageId}`}>{props.inlineContent.props.title || "Pagina"}</a>,
    render: (props) => (
      <span
        className="nclone-pagelink"
        contentEditable={false}
        role="link"
        tabIndex={0}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const id = props.inlineContent.props.pageId;
          if (id) getEditorBridge(props.editor)?.navigate(id);
        }}
      >
        {props.inlineContent.props.title || "Pagina"}
      </span>
    ),
  },
);

export const ncloneSchema = withMultiColumn(BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    quote: quoteSpec,
    toggleListItem: toggleSpec,
    callout: calloutBlock(),
    pageRef: pageRefBlock(),
    embed: embedBlock(),
    bookmark: bookmarkBlock(),
    equation: equationBlock(),
    toc: tocBlock(),
    nbutton: buttonBlock(),
    synced: syncedBlock(),
    dbView: dbViewBlock(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    mention,
    pageLink,
  },
}));

export type NcloneSchema = typeof ncloneSchema;
