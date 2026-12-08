// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The administrator's routes to the recipes of this instance's own library: the list, one recipe, and a change of one
 * (`?dryRun=true` answers what it would give and stores nothing). The rules are `LibraryRecipesService`'s.
 *
 * Auth: AdminSessionGuard, like the rest of /api/admin.
 */
import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import {
  DryRunQuery,
  LibraryRecipe,
  LibraryRecipeListQuery,
  LibraryRecipePage,
  LibraryRecipePatch,
  LibraryRecipeSaved,
} from '@diet-app/shared';
import { Answers } from '../../common/answers.decorator.js';
import { requiredUuid, ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { AdminSessionGuard } from '../admin-session.guard.js';
import { LibraryRecipesService } from './library-recipes.service.js';

@Controller('admin/library')
@UseGuards(AdminSessionGuard)
export class LibraryRecipesController {
  constructor(private readonly library: LibraryRecipesService) {}

  /** The library's own recipes, newest first, narrowed by a word of a title or of the slug. */
  @Get('recipes')
  @Answers(LibraryRecipePage)
  list(
    @Query(new ZodValidationPipe(LibraryRecipeListQuery)) query: LibraryRecipeListQuery,
  ): Promise<LibraryRecipePage> {
    return this.library.list(query);
  }

  /** One recipe of the library's own. */
  @Get('recipes/:id')
  @Answers(LibraryRecipe)
  get(@Param('id', requiredUuid) id: string): Promise<LibraryRecipe> {
    return this.library.get(id);
  }

  /**
   * Change a recipe of the library's own, at once and in place, and write the instance's files again. With
   * `?dryRun=true` the recipe is answered as the change would leave it, and nothing is stored.
   */
  @Patch('recipes/:id')
  @Answers(LibraryRecipeSaved)
  edit(
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(LibraryRecipePatch)) patch: LibraryRecipePatch,
    @Query(new ZodValidationPipe(DryRunQuery)) { dryRun }: DryRunQuery,
  ): Promise<LibraryRecipeSaved> {
    return this.library.edit(id, patch, { dryRun });
  }
}
