import { Location } from '@angular/common';
import { Component, inject } from '@angular/core';
import { FormBuilder, FormGroup } from '@angular/forms';
import { NavigationEnd, PRIMARY_OUTLET, Router } from '@angular/router';
import { distinctUntilChanged, filter, map, startWith } from 'rxjs';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.sass'],
})
export class AppComponent {
  private readonly router = inject(Router);
  readonly showSiteLinks = this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map(event => event.urlAfterRedirects),
    startWith(inject(Location).path()),
    map(url => {
      const tree = this.router.parseUrl(url);
      const segments = tree.root.children[PRIMARY_OUTLET]?.segments;
      return !(segments?.length === 1 && segments[0].path === 'yeah' && tree.queryParamMap.has('id'));
    }),
    distinctUntilChanged()
  );

  file?: File;
  formGroup!: FormGroup;

  constructor(private fb: FormBuilder) { }

  ngOnInit(): void {
    this.formGroup = this.fb.group({
      file: this.fb.control(this.file)
    });
  }
}
