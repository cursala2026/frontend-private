import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { CoursesService, Course } from '../../../../core/services/courses.service';
import { InfoService } from '../../../../core/services/info.service';
import { BunnyConfigService } from '../../../../core/services/bunny-config.service';
import { AuthService } from '../../../../core/services/auth.service';
import { UserRole } from '../../../../core/models/user-role.enum';

@Component({
  selector: 'app-course-edit',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './course-edit.component.html',
})
export class CourseEditComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private fb = inject(FormBuilder);
  private coursesService = inject(CoursesService);
  private infoService = inject(InfoService);
  private bunnyConfigService = inject(BunnyConfigService);
  private authService = inject(AuthService);

  courseForm!: FormGroup;
  course = signal<Course | null>(null);
  loading = signal<boolean>(true);
  saving = signal<boolean>(false);
  courseId: string | null = null;
  imagePreview: string | null = null;
  selectedImageFile: File | null = null;
  deleteImage: boolean = false;
  originalImageUrl: string | null = null;
  programStatus = signal<'sincronizado' | 'pendiente' | 'error'>('pendiente');

  isLockedForReview = computed(
    () => this.course()?.status === 'PENDING_REVIEW' && !this.authService.hasRole(UserRole.ADMIN)
  );
  ngOnInit(): void {
    this.courseId = this.route.snapshot.paramMap.get('courseId');
    if (this.courseId) {
      this.initForm();
      this.loadCourse();
    } else {
      this.infoService.showError('ID de curso no válido');
      this.router.navigate(['/profesor/courses']);
    }
  }

  initForm(): void {
  this.courseForm = this.fb.group({
    name: ['', [Validators.required]],
    description: ['', [Validators.maxLength(350)]],
    longDescription: ['', [Validators.maxLength(850)]],
    modality: ['', [Validators.required]],
    price: [0],
    maxInstallments: [1],
    interestFree: [false],
    days: ['', [Validators.required]],
    time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):([0-5]\d)$/)]],
    startDate: ['', [Validators.required]],
    registrationOpenDate: [''],
    numberOfClasses: [0, [Validators.required, Validators.min(1)]],
    duration: [0, [Validators.required, Validators.min(0.5)]],
    imageFile: [null]
  });

  // ✅ Validador cruzado: fecha de inicio debe ser posterior a fecha de inscripción
  this.courseForm.addValidators((group) => {
    const startDate = group.get('startDate')?.value;
    const registrationOpenDate = group.get('registrationOpenDate')?.value;
    if (startDate && registrationOpenDate) {
      const start = new Date(startDate);
      const registration = new Date(registrationOpenDate);
      if (start < registration) {
        return { startBeforeRegistration: true };
      }
    }
    return null;
  });
} // ← esta llave cierra initForm()

  loadCourse(): void {
    if (!this.courseId) return;

    this.loading.set(true);
    this.coursesService.getCourseById(this.courseId).subscribe({
      next: (response: any) => {
        const courseData = response?.data || response;
        this.course.set(courseData);

        // Actualizar estado del programa
        if (courseData.pdfSynced === true){
          this.programStatus.set('sincronizado');
        } else {
          this.programStatus.set(courseData.pdfSyncError ? 'error' : 'pendiente');
        }

        // Convertir days de array a string si es necesario
        const daysValue = courseData.days && Array.isArray(courseData.days) 
          ? courseData.days.join(', ') 
          : courseData.days || '';

        // Formatear fechas para el input date
        const formatDate = (date: string | Date | undefined): string => {
          if (!date) return '';
          const d = new Date(date);
          if (isNaN(d.getTime())) return '';
          return d.toISOString().split('T')[0];
        };

        this.courseForm.patchValue({
          name: courseData.name || '',
          description: courseData.description || '',
          longDescription: courseData.longDescription || '',
          modality: courseData.modality || '',
          price: courseData.price || 0,
          maxInstallments: courseData.maxInstallments || 1,
          interestFree: courseData.interestFree || false,
          days: daysValue,
          time: courseData.time || '',
          startDate: formatDate(courseData.startDate),
          registrationOpenDate: formatDate(courseData.registrationOpenDate),
          numberOfClasses: courseData.numberOfClasses || 0,
          duration: courseData.duration || 0
        });
        if (this.isLockedForReview()) {
          this.courseForm.disable();
        } else {
          this.courseForm.enable();
        }

        // Cargar preview de imagen
        if (courseData.imageUrl) {
          this.imagePreview = this.getCourseImageUrl(courseData.imageUrl);
          this.originalImageUrl = courseData.imageUrl;
        }

        this.loading.set(false);
      },
      error: (error) => {
        console.error('Error loading course:', error);
        this.infoService.showError('Error al cargar el curso');
        this.loading.set(false);
        this.router.navigate(['/profesor/courses']);
      }
    });
  }

  onImageSelected(event: Event): void {
  if (this.isLockedForReview()) return;
  const input = event.target as HTMLInputElement;
  if (input.files && input.files[0]) {
    const file = input.files[0];

    // ✅ Validar que sea imagen
    if (!file.type.startsWith('image/')) {
      this.infoService.showError('Solo se permiten imágenes (PNG, JPG, GIF). No se permiten videos.');
      input.value = '';
      return;
    }

    // Validar tamaño máximo (10MB)
    const maxSize = 10 * 1024 * 1024;
    if (file.size > maxSize) {
      this.infoService.showError('La imagen no puede superar los 10MB.');
      input.value = '';
      return;
    }

    this.selectedImageFile = file;
    this.deleteImage = false;
    this.courseForm.markAsDirty();
    const reader = new FileReader();
    reader.onload = (e: any) => {
      this.imagePreview = e.target.result;
    };
    reader.readAsDataURL(this.selectedImageFile);
  }
}

  longDescriptionLength(): number {
    const val = this.courseForm.get('longDescription')?.value || '';
    return typeof val === 'string' ? val.length : 0;
  }

  updateLongDescriptionCount(): void {
    const ctrl = this.courseForm.get('longDescription');
    if (!ctrl) return;
    let val = ctrl.value || '';
    if (val && val.length > 850) {
      val = val.slice(0, 850);
      ctrl.setValue(val);
    }
    this.courseForm.markAsDirty();
  }

  descriptionLength(): number {
    const val = this.courseForm.get('description')?.value || '';
    return typeof val === 'string' ? val.length : 0;
  }

  updateDescriptionCount(): void {
    const ctrl = this.courseForm.get('description');
    if (!ctrl) return;
    let val = ctrl.value || '';
    if (val && val.length > 350) {
      val = val.slice(0, 350);
      ctrl.setValue(val);
    }
    this.courseForm.markAsDirty();
  }

  removeImage(): void {
    if (this.isLockedForReview()) return;
    this.imagePreview = null;
    this.selectedImageFile = null;
    this.deleteImage = true;
    this.courseForm.markAsDirty();
  }

  getCourseImageUrl(imageUrl?: string): string {
    return this.bunnyConfigService.getCourseImageUrl(imageUrl);
  }

  handleImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    img.style.display = 'none';
  }

  onSubmit(): void {
    if (this.isLockedForReview()) return;
    if (this.courseForm.invalid) {
      this.infoService.showError('Por favor, completa todos los campos requeridos');
      return;
    }

    this.saving.set(true);
    
    // Obtener valores del formulario (getRawValue incluye campos deshabilitados)
    const formValue = this.courseForm.getRawValue();
    
    // Procesar los datos antes de enviar
    const processedData: any = {
      ...formValue,
      // Convertir days de string a array si es necesario
      days: formValue.days && typeof formValue.days === 'string'
        ? formValue.days.split(',').map((d: string) => d.trim()).filter((d: string) => d.length > 0)
        : formValue.days
    };
    
    // Excluir campos de precio y financiación del envío (profesores no pueden editarlos)
    delete processedData.price;
    delete processedData.maxInstallments;
    delete processedData.interestFree;

    // Agregar archivo de imagen si se seleccionó uno nuevo
    if (this.selectedImageFile) {
      processedData.imageFile = this.selectedImageFile;
    }
    
    // Si se debe eliminar la imagen, enviar señal al backend
    if (this.deleteImage && !this.selectedImageFile) {
      processedData.deleteImage = true;
    }

    if (this.courseId) {
      // Asegurar que description y longDescription no excedan sus límites antes de enviar
      if (processedData.description) {
        processedData.description = processedData.description.slice(0, 350);
      }
      if (processedData.longDescription) {
        processedData.longDescription = processedData.longDescription.slice(0, 850);
      }
      this.coursesService.updateCourse(this.courseId, processedData).subscribe({
        next: () => {
          this.infoService.showSuccess('Curso actualizado exitosamente');
          this.router.navigate(['/profesor/courses']);
        },
        error: (error) => {
          console.error('Error updating course:', error);
          const errorMsg = error?.error?.message || 'Error al actualizar el curso';
          this.infoService.showError(errorMsg);
          this.saving.set(false);
        }
      });
    }
  }

  cancel(): void {
    this.router.navigate(['/profesor/courses']);
  }
}

