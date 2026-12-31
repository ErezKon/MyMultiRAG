import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';

describe('App', () => {
    it('renders only the router outlet', () => {
        TestBed.configureTestingModule({ imports: [App], providers: [provideRouter([])] });
        const fixture = TestBed.createComponent(App);
        fixture.detectChanges();
        const el = fixture.nativeElement as HTMLElement;
        expect(el.querySelector('router-outlet')).not.toBeNull();
        expect(el.children).toHaveLength(1);
    });
});
