import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { AttachmentRepo } from '@docmost/db/repos/attachment/attachment.repo';
import { AttachmentType } from '../../../core/attachment/attachment.constants';
import { getAttachmentFolderPath } from '../../../core/attachment/attachment.utils';
import * as mammoth from 'mammoth';
import { MultipartFile } from '@fastify/multipart';
import * as path from 'path';
import {
  htmlToJson,
  jsonToText,
  tiptapExtensions,
} from '../../../collaboration/collaboration.util';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import {
  bufferMultipartFile,
  generateSlugId,
  sanitizeFileName,
  streamMultipartFile,
} from '../../../common/helpers';
import { generateJitteredKeyBetween } from 'fractional-indexing-jittered';
import { TiptapTransformer } from '@hocuspocus/transformer';
import * as Y from 'yjs';
import { markdownToHtml } from '@docmost/editor-ext';
import {
  FileTaskStatus,
  FileTaskType,
  getFileTaskFolderPath,
} from '../utils/file.utils';
import { v7 as uuid7 } from 'uuid';
import { StorageService } from '../../storage/storage.service';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QueueJob, QueueName } from '../../queue/constants';
import { ModuleRef } from '@nestjs/core';
import { loadImportHtml } from '../utils/import-dates';
import { normalizeImportHtml } from '../utils/import-formatter';

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private readonly pageRepo: PageRepo,
    private readonly attachmentRepo: AttachmentRepo,
    private readonly storageService: StorageService,
    @InjectKysely() private readonly db: KyselyDB,
    @InjectQueue(QueueName.FILE_TASK_QUEUE)
    private readonly fileTaskQueue: Queue,
    private moduleRef: ModuleRef,
  ) {}

  async importPage(
    filePromise: Promise<MultipartFile>,
    userId: string,
    spaceId: string,
    workspaceId: string,
  ) {
    const file = await filePromise;
    const fileExtension = path.extname(file.filename).toLowerCase();
    const fileName = sanitizeFileName(
      path.basename(file.filename, fileExtension),
    );

    // Special streaming path for PDFs so even huge multi-hundred-MB PDFs import cleanly with inline PDF viewer
    if (fileExtension === '.pdf') {
      return this.importPdfAsEmbeddedPage(
        file,
        fileName,
        userId,
        spaceId,
        workspaceId,
      );
    }

    const fileBuffer = await bufferMultipartFile(file);
    const fileContent = fileBuffer.toString();

    let prosemirrorState = null;
    let createdPage = null;

    const pageId = fileExtension === '.docx' ? uuid7() : undefined;

    try {
      if (fileExtension === '.md' || fileExtension === '.markdown') {
        prosemirrorState = await this.processMarkdown(fileContent);
      } else if (fileExtension === '.html' || fileExtension === '.htm') {
        prosemirrorState = await this.processHTML(fileContent, spaceId);
      } else if (fileExtension === '.docx') {
        prosemirrorState = await this.processDocx(
          fileBuffer,
          workspaceId,
          spaceId,
          pageId,
          userId,
        );
      } else if (
        ['.txt', '.csv', '.json', '.xml', '.yaml', '.yml'].includes(fileExtension)
      ) {
        prosemirrorState = await this.processPlainText(
          fileContent,
          fileExtension,
        );
      }
    } catch (err) {
      const message = 'Error processing file content';
      this.logger.error(message, err);
      throw new BadRequestException(message);
    }

    if (!prosemirrorState) {
      const message = 'Failed to create ProseMirror state';
      this.logger.error(message);
      throw new BadRequestException(message);
    }

    const { title, prosemirrorJson } = this.extractTitleAndRemoveHeading(
      prosemirrorState,
      { anyHeadingLevel: true },
    );

    const pageTitle = title || fileName;

    if (prosemirrorJson) {
      try {
        const pagePosition = await this.getNewPagePosition(spaceId);

        createdPage = await this.pageRepo.insertPage({
          ...(pageId ? { id: pageId } : {}),
          slugId: generateSlugId(),
          title: pageTitle,
          content: prosemirrorJson,
          textContent: jsonToText(prosemirrorJson),
          ydoc: await this.createYdoc(prosemirrorJson),
          position: pagePosition,
          spaceId: spaceId,
          creatorId: userId,
          workspaceId: workspaceId,
          lastUpdatedById: userId,
        });

        this.logger.debug(
          `Successfully imported "${title}${fileExtension}. ID: ${createdPage.id} - SlugId: ${createdPage.slugId}"`,
        );
      } catch (err) {
        const message = 'Failed to create imported page';
        this.logger.error(message, err);
        throw new BadRequestException(message);
      }
    }

    return createdPage;
  }

  async processMarkdown(markdownInput: string): Promise<any> {
    try {
      const html = await markdownToHtml(markdownInput);
      return this.processHTML(html);
    } catch (err) {
      throw err;
    }
  }

  async processHTML(htmlInput: string, spaceId?: string): Promise<any> {
    try {
      const $ = loadImportHtml(htmlInput);
      normalizeImportHtml($, $.root(), spaceId);
      return htmlToJson($.html() || '');
    } catch (err) {
      throw err;
    }
  }

  async processPlainText(textInput: string, ext: string): Promise<any> {
    const escapeHtml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    if (ext === '.txt') {
      const paragraphs = String(textInput || '')
        .split(/\r?\n\r?\n/)
        .map((block) => `<p>${escapeHtml(block).replace(/\r?\n/g, '<br/>')}</p>`)
        .join('');
      return this.processHTML(paragraphs || '<p></p>');
    }
    const lang = ext.replace('.', '');
    const html = `<pre><code class="language-${lang}">${escapeHtml(textInput || '')}</code></pre>`;
    return this.processHTML(html);
  }

  async importPdfAsEmbeddedPage(
    file: MultipartFile,
    pageTitle: string,
    userId: string,
    spaceId: string,
    workspaceId: string,
  ) {
    const safeFileName = `${sanitizeFileName(pageTitle) || 'document'}.pdf`.slice(0, 255);
    const attachmentId = uuid7();
    const folderPath = getAttachmentFolderPath(AttachmentType.File, workspaceId);
    const filePath = `${folderPath}/${attachmentId}/${safeFileName}`;

    const fileSize = await streamMultipartFile(file, (stream) =>
      this.storageService.uploadStream(filePath, stream),
    );

    const pagePosition = await this.getNewPagePosition(spaceId);
    const pdfSrc = `/api/files/${attachmentId}/${encodeURIComponent(safeFileName)}`;
    const prosemirrorJson = {
      type: 'doc',
      content: [
        {
          type: 'pdf',
          attrs: {
            src: pdfSrc,
            name: safeFileName,
            attachmentId,
            size: fileSize,
            width: 800,
            height: 680,
          },
        },
        {
          type: 'paragraph',
        },
      ],
    };

    const createdPage = await this.pageRepo.insertPage({
      slugId: generateSlugId(),
      title: pageTitle || 'Imported PDF',
      content: prosemirrorJson,
      textContent: pageTitle || safeFileName,
      ydoc: await this.createYdoc(prosemirrorJson),
      position: pagePosition,
      spaceId,
      creatorId: userId,
      workspaceId,
      lastUpdatedById: userId,
    });

    await this.attachmentRepo.insertAttachment({
      id: attachmentId,
      fileName: safeFileName,
      filePath,
      fileSize,
      fileExt: '.pdf',
      mimeType: 'application/pdf',
      type: AttachmentType.File,
      creatorId: userId,
      pageId: createdPage.id,
      spaceId,
      workspaceId,
    });

    return createdPage;
  }

  async processDocx(
    fileBuffer: Buffer,
    workspaceId: string,
    spaceId: string,
    pageId: string,
    userId: string,
  ): Promise<any> {
    try {
      const converted = await mammoth.convertToHtml({ buffer: fileBuffer });
      return this.processHTML(converted.value || '<p></p>', spaceId);
    } catch (err) {
      this.logger.error('Failed to convert DOCX with mammoth', err);
      throw new BadRequestException('Failed to import Word (.docx) document.');
    }
  }

  async processPdf(
    fileBuffer: Buffer,
    workspaceId: string,
    spaceId: string,
    pageId: string,
    userId: string,
  ): Promise<any> {
    let PdfImportModule: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      PdfImportModule = require('./../../../ee/document-import/pdf-import.service');
    } catch (err) {
      this.logger.error(
        'PDF import requested but EE module not bundled in this build',
      );
      throw new BadRequestException(
        'This feature requires a valid enterprise license.',
      );
    }

    const pdfImportService = this.moduleRef.get(
      PdfImportModule.PdfImportService,
      { strict: false },
    );

    const html = await pdfImportService.convertPdfToHtml(
      fileBuffer,
      workspaceId,
      spaceId,
      pageId,
      userId,
    );

    return this.processHTML(html);
  }

  async createYdoc(prosemirrorJson: any): Promise<Buffer | null> {
    if (prosemirrorJson) {
      // this.logger.debug(`Converting prosemirror json state to ydoc`);

      const ydoc = TiptapTransformer.toYdoc(
        prosemirrorJson,
        'default',
        tiptapExtensions,
      );

      Y.encodeStateAsUpdate(ydoc);

      return Buffer.from(Y.encodeStateAsUpdate(ydoc));
    }
    return null;
  }

  extractTitleAndRemoveHeading(
    prosemirrorState: any,
    opts?: { anyHeadingLevel?: boolean },
  ) {
    let title: string | null = null;

    const content = prosemirrorState.content ?? [];
    const firstNode = content[0];

    // Keep headings with inline dates or bookmarks in the editable body.
    const isTitleHeading =
      firstNode?.type === 'heading' &&
      (opts?.anyHeadingLevel || firstNode.attrs?.level === 1) &&
      !firstNode.content?.some(
        (node) => node.type === 'date' || node.type === 'sectionAnchor',
      );

    if (isTitleHeading) {
      const headingText = (firstNode.content ?? [])
        .map((node: any) => node.text ?? '')
        .join('')
        .trim();

      if (headingText) {
        title = headingText;
        content.shift();
      }
    }

    // ensure at least one paragraph
    if (content.length === 0) {
      content.push({
        type: 'paragraph',
        content: [],
      });
    }

    return {
      title,
      prosemirrorJson: {
        ...prosemirrorState,
        content,
      },
    };
  }

  async getNewPagePosition(
    spaceId: string,
    parentPageId?: string,
  ): Promise<string> {
    let query = this.db
      .selectFrom('pages')
      .select(['id', 'position'])
      .where('spaceId', '=', spaceId)
      .orderBy('position', (ob) => ob.collate('C').desc())
      .limit(1);

    if (parentPageId) {
      query = query.where('parentPageId', '=', parentPageId);
    } else {
      query = query.where('parentPageId', 'is', null);
    }

    const lastPage = await query.executeTakeFirst();

    if (lastPage) {
      return generateJitteredKeyBetween(lastPage.position, null);
    } else {
      return generateJitteredKeyBetween(null, null);
    }
  }

  async importZip(
    filePromise: Promise<MultipartFile>,
    source: string,
    userId: string,
    spaceId: string,
    workspaceId: string,
  ) {
    const file = await filePromise;
    const fileExtension = path.extname(file.filename).toLowerCase();
    const fileName = sanitizeFileName(
      path.basename(file.filename, fileExtension),
    );
    const fileNameWithExt = fileName + fileExtension;

    const fileTaskId = uuid7();
    const filePath = `${getFileTaskFolderPath(FileTaskType.Import, workspaceId)}/${fileTaskId}/${fileNameWithExt}`;

    // upload file
    const fileSize = await streamMultipartFile(file, (stream) =>
      this.storageService.upload(filePath, stream),
    );

    const fileTask = await this.db
      .insertInto('fileTasks')
      .values({
        id: fileTaskId,
        type: FileTaskType.Import,
        source: source,
        status: FileTaskStatus.Processing,
        fileName: fileNameWithExt,
        filePath: filePath,
        fileSize: fileSize,
        fileExt: 'zip',
        creatorId: userId,
        spaceId: spaceId,
        workspaceId: workspaceId,
      })
      .returningAll()
      .executeTakeFirst();

    await this.fileTaskQueue.add(QueueJob.IMPORT_TASK, {
      fileTaskId: fileTaskId,
    });

    return fileTask;
  }
}
