import { ApplicationRef, EnvironmentInjector, createComponent } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Placeholder } from './placeholder';

describe('Placeholder', () => {
    it('renders icon, title, text and projected content', () => {
        const button = document.createElement('button');
        button.textContent = 'Go';
        const ref = createComponent(Placeholder, {
            environmentInjector: TestBed.inject(EnvironmentInjector),
            projectableNodes: [[button]],
        });
        ref.setInput('icon', 'smart_toy');
        ref.setInput('title', 'No agents yet');
        ref.setInput('text', 'Create one.');
        TestBed.inject(ApplicationRef).attachView(ref.hostView);
        ref.changeDetectorRef.detectChanges();
        const el = ref.location.nativeElement as HTMLElement;
        expect(el.querySelector('mat-icon')?.textContent).toBe('smart_toy');
        expect(el.querySelector('h1')?.textContent).toBe('No agents yet');
        expect(el.querySelector('p')?.textContent).toBe('Create one.');
        expect(el.querySelector('section button')?.textContent).toBe('Go');
    });

    it('uses default icon and text', () => {
        const fixture = TestBed.createComponent(Placeholder);
        fixture.componentRef.setInput('title', 'Soon');
        fixture.detectChanges();
        const el = fixture.nativeElement as HTMLElement;
        expect(el.querySelector('mat-icon')?.textContent).toBe('construction');
        expect(el.querySelector('p')?.textContent).toBe('Coming soon.');
    });
});
