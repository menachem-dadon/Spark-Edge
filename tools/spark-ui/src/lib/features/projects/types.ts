// The projects as the manager keeps them (/api/projects).
export interface ProjectFields {
	name: string;
	// Added to the system message of every conversation in the project.
	instructions: string;
	// The model that new conversations of the project prefer, or an empty text.
	model: string;
}

export interface ProjectFile {
	id: string;
	name: string;
	// The bytes of the file that the user chose.
	size: number;
	// The length of its text.
	chars: number;
}

// Only the text of a file is kept, as this is all that the model reads.
export interface ProjectFileInput {
	id?: string;
	name: string;
	size: number;
	text: string;
}

interface Kept extends ProjectFields {
	id: string;
	created_at: number;
	updated_at: number;
	revision: number;
}

export interface Project extends Kept {
	files: ProjectFile[];
}

export interface ProjectContent extends Kept {
	files: Required<ProjectFileInput>[];
}

export interface ProjectList {
	projects: Project[];
	revision: number;
}
