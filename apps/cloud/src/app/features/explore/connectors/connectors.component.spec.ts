import { Component, input } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ExploreConnectorsComponent } from './connectors.component'
import type { IXpertWorkspace } from '@xpert-ai/contracts'

@Component({
  selector: 'xp-connector-catalog-host',
  standalone: true,
  template: '<div data-connector-remote-host></div>'
})
class ConnectorCatalogHostStubComponent {
  readonly workspace = input<IXpertWorkspace>()
  readonly search = input('')
  readonly active = input(true)
}

describe('Explore connectors', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ExploreConnectorsComponent] })
      .overrideComponent(ExploreConnectorsComponent, {
        set: { imports: [ConnectorCatalogHostStubComponent] }
      })
      .compileComponents()
  })
  it('renders the connector catalog through the remote host', () => {
    const fixture = TestBed.createComponent(ExploreConnectorsComponent)
    fixture.componentRef.setInput('workspace', {
      id: 'workspace-1',
      name: 'Team',
      organizationId: 'organization-1'
    } as IXpertWorkspace)
    fixture.componentRef.setInput('search', 'github')
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('[data-connector-remote-host]')).not.toBeNull()
  })
  it('keeps the selected workspace and search as host inputs', () => {
    const fixture = TestBed.createComponent(ExploreConnectorsComponent)
    const workspace = { id: 'workspace-2', name: 'Other', organizationId: 'organization-2' } as IXpertWorkspace
    fixture.componentRef.setInput('workspace', workspace)
    fixture.componentRef.setInput('search', 'mail')
    fixture.detectChanges()

    expect(fixture.componentInstance.workspace()).toBe(workspace)
    expect(fixture.componentInstance.search()).toBe('mail')
  })

  it('forwards the active state to the remote host', () => {
    const fixture = TestBed.createComponent(ExploreConnectorsComponent)
    fixture.componentRef.setInput('workspace', {
      id: 'workspace-3',
      name: 'Team',
      organizationId: 'organization-1'
    } as IXpertWorkspace)
    fixture.componentRef.setInput('active', false)
    fixture.detectChanges()

    const host = fixture.debugElement.children[0].componentInstance as ConnectorCatalogHostStubComponent
    expect(host.active()).toBe(false)
  })
})
