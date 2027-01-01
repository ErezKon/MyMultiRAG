import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConversationsApi } from './conversations.api';

describe('ConversationsApi: open chats and attachments', () => {
    let api: ConversationsApi;
    let http: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        api = TestBed.inject(ConversationsApi);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('list({ agentId: "none" }) asks for the open chats', () => {
        api.list({ agentId: 'none' }).subscribe();
        http.expectOne('/api/conversations?agentId=none').flush([]);
    });

    it('uploads in the field "files", deletes, and builds the file URL', () => {
        api.uploadAttachments('c1', [new File(['a'], 'א.png'), new File(['b'], 'b.pdf')]).subscribe();
        const upload = http.expectOne({ method: 'POST', url: '/api/conversations/c1/attachments' });
        expect((upload.request.body as FormData).getAll('files').map((f) => (f as File).name)).toEqual(['א.png', 'b.pdf']);
        upload.flush([]);
        api.deleteAttachment('c1', 'x').subscribe();
        http.expectOne({ method: 'DELETE', url: '/api/conversations/c1/attachments/x' }).flush(null);
        expect(api.attachmentUrl('c1', 'x')).toBe('/api/conversations/c1/attachments/x/download');
    });
});
