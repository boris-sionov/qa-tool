import {NgModule} from '@angular/core';
import {CommonModule, NgOptimizedImage} from '@angular/common';
import {FormsModule, ReactiveFormsModule} from "@angular/forms";
import {WizardComponent, WizardFooterTemplateDirective} from './wizard/wizard.component';
import {SharedModule} from "../shared/shared.module";
import {NgbAccordionModule, NgbCollapse, NgbNavModule, NgbTooltipModule} from "@ng-bootstrap/ng-bootstrap";
import {AddDeviceComponent} from "./wizard/add-device/add-device.component";
import {RetryFailedComponent} from './retry-failed/retry-failed.component';
import {DeviceEditorComponent} from "./device-editor/device-editor.component";


@NgModule({
    declarations: [
        WizardComponent,
        AddDeviceComponent,
        RetryFailedComponent,
    ],
    imports: [
        CommonModule,
        ReactiveFormsModule,
        SharedModule,
        NgbNavModule,
        NgbAccordionModule,
        NgbTooltipModule,
        FormsModule,
        NgbCollapse,
        NgOptimizedImage,
        DeviceEditorComponent,
        WizardFooterTemplateDirective,
    ]
})
export class AddDeviceModule {
}
