# The codes a request is refused with

Written by `npm run contract` from the source of the API and from the message catalogue (`apps/web/messages/`); a test fails when this file is not what the command writes.

A refusal is an `ApiError`: its `error` is one of the 232 codes below, and its `message` an English sentence for a log. What a person is shown is the sentence of their language: `errors.<code>` in the catalogue of that language, which has one for every code. A text in braces is filled in from the `details` of the answer where the code has any. The status is the one the source gives beside the code; a code that is handed on to whatever throws it is listed without one.

The same list is in `errors.json`, for a client to copy: each code with its statuses and its sentence in each language.

| Code | Status | In English | In Polish |
|---|---|---|---|
| `ADMIN_DISABLED` | 403 | The admin panel is disabled on this instance. | Panel administracyjny jest wyłączony na tej instancji. |
| `ADMIN_SECOND_FACTOR_CODE_REQUIRED` | 401 | The panel has two-step sign-in on: enter the code from your authenticator app as well. | Panel ma włączone logowanie dwuetapowe: podaj też kod z aplikacji uwierzytelniającej. |
| `ADMIN_SECOND_FACTOR_RESET_SET` | 409 | ADMIN_SECOND_FACTOR_RESET is on: a second step would be removed at the next start. Switch it off and restart the API first. | ADMIN_SECOND_FACTOR_RESET jest włączone: drugi etap zostałby usunięty przy następnym starcie. Najpierw wyłącz tę opcję i zrestartuj API. |
| `AI_CONFIG_NOT_FOUND` | 404 | AI provider configuration not found. | Nie znaleziono konfiguracji dostawcy AI. |
| `AI_DATA_POLICY_REFUSED` | 409 | OpenRouter refused: no provider of the model meets your choice of providers or the privacy settings of your OpenRouter account — change the choice or the model in the AI settings. | OpenRouter odmówił: żaden dostawca modelu nie spełnia Twojego wyboru dostawców ani ustawień prywatności Twojego konta OpenRouter — zmień wybór albo model w ustawieniach AI. |
| `AI_DRAFT_DAILY_LIMIT` | 429 | AI has written as many recipes for you as it may in one day. Try again tomorrow. | AI napisało już dla Ciebie tyle przepisów, ile może w ciągu jednego dnia. Spróbuj ponownie jutro. |
| `AI_DRAFT_INVALID` | 400 | AI returned a malformed recipe draft — try again, or change what you chose. | AI zwróciło niepoprawny szkic przepisu — spróbuj ponownie albo zmień wybrane opcje. |
| `AI_DRAFT_OFF_DIET` | 400 | The AI's recipe does not fit the diet you asked for — try again. | Przepis od AI nie pasuje do diety, o którą prosisz — spróbuj ponownie. |
| `AI_DRAFT_OFF_TARGET` | 400 | The AI's recipe came out far from the calories you asked for — try again. | Przepis od AI wyszedł daleko od kaloryczności, o którą prosisz — spróbuj ponownie. |
| `AI_DRAFT_UNKNOWN_INGREDIENT` | 400 | AI proposed an ingredient it was not offered — try again. | AI zaproponowało składnik, którego nie było na liście — spróbuj ponownie. |
| `AI_INSTANCE_DATA_POLICY_REFUSED` | 503 | OpenRouter refused: no provider of this instance's model meets the choice of providers its operator set. | OpenRouter odmówił: żaden dostawca modelu tej instancji nie spełnia wyboru dostawców, który ustawia jej operator. |
| `AI_INSTANCE_LIMIT_REACHED` | 403 | This instance's shared AI requests for the month are used up. | Wspólna pula zapytań AI tej instancji na ten miesiąc została wykorzystana. |
| `AI_INSTANCE_PROVIDER_REFUSED` | 503 | This instance's AI provider refused the request — its operator has to see to it. | Dostawca AI tej instancji odrzucił zapytanie — musi to sprawdzić jej operator. |
| `AI_KEY_REFUSED` | 409 | The AI provider refused your key — check it, or enter a new one, in the AI settings. | Dostawca AI odrzucił Twój klucz — sprawdź go albo wpisz nowy w ustawieniach AI. |
| `AI_KEY_UNREADABLE` | 409 | A saved AI provider key can no longer be read — enter it again in the AI settings. | Zapisanego klucza dostawcy AI nie da się już odczytać — wprowadź go ponownie w ustawieniach AI. |
| `AI_MONTHLY_LIMIT_REACHED` | 403 | You've used your AI requests for this month. | Skończył się Twój miesięczny limit zapytań AI. |
| `AI_NEW_ACCOUNTS_LIMIT_REACHED` | 403 | New accounts have used their part of this instance's AI requests for now. Once your account is no longer new, it has its full limit. | Nowe konta wykorzystały na razie swoją część zapytań AI tej instancji. Gdy konto przestanie być nowe, dostanie pełny limit. |
| `AI_NOT_CONFIGURED` | 409 | No AI provider is set up for your account — choose one in the AI settings. | Nie masz skonfigurowanego dostawcy AI — wybierz go w ustawieniach AI. |
| `AI_NOT_PERMITTED` | 403 | The instance's AI is not open to your account. | AI instancji nie jest dostępne dla Twojego konta. |
| `AI_NO_CREDITS` | 409 | Your account at the AI provider has no credits left, or reached its spending limit. | Na Twoim koncie u dostawcy AI skończyły się środki albo został wyczerpany limit wydatków. |
| `AI_NO_RETENTION_BUSY` | 503 | The model is overloaded for now at the providers that keep no data, the only ones your choice allows. Try again in a few minutes, or choose “No training on the data” in the AI settings: more providers serve it then. | Model jest teraz przeciążony u dostawców, którzy nie przechowują danych, a tylko na nich pozwala Twój wybór. Spróbuj za kilka minut albo wybierz w ustawieniach AI „Bez trenowania na danych”: dostawców jest wtedy więcej. |
| `AI_PROVIDER_BUSY` | 503 | The model is overloaded at the AI provider for now — try again in a few minutes. | Model jest teraz przeciążony u dostawcy AI — spróbuj ponownie za kilka minut. |
| `AI_PROVIDER_TIMEOUT` | 503 | AI provider was too slow — try a smaller model or a cloud provider. | Dostawca AI był zbyt wolny — wybierz mniejszy model lub usługę w chmurze. |
| `AI_REQUEST_REFUSED` | 409 | The AI provider refused the request — check the model in the AI settings, and the settings of your account at the provider. | Dostawca AI odrzucił zapytanie — sprawdź model w ustawieniach AI oraz ustawienia swojego konta u dostawcy. |
| `AI_UNAVAILABLE` | 503 | The AI provider didn't respond — try again in a moment. | Dostawca AI nie odpowiedział — spróbuj ponownie za chwilę. |
| `AUTH_REQUIRED` | 401 | Sign in to continue. | Zaloguj się, aby kontynuować. |
| `BAD_REQUEST` | 400 | The request could not be understood. | Nie udało się zrozumieć żądania. |
| `BEST_BEFORE_PAST` | 400 | A new best-before day is today or later. | Nowa data ważności to dziś albo później. |
| `BROWSER_CODES_USED_UP` | 429 | The app has signed a browser in too many times in the last hour. Sign in here, or try again later. | Aplikacja logowała przeglądarkę zbyt wiele razy w ostatniej godzinie. Zaloguj się tutaj albo spróbuj później. |
| `BYOK_NO_PROVIDER` | 400 | Add at least one provider key before switching to bring-your-own. | Dodaj co najmniej jeden klucz dostawcy, zanim przełączysz się na własny klucz. |
| `CHANGE_NOT_UNDOABLE` | 409 | This change can no longer be taken back: its days changed since. | Tej zmiany nie da się już cofnąć: jej dni zmieniły się od tego czasu. |
| `CONFLICT` | 409 | That already exists. | Taki wpis już istnieje. |
| `CUSTOM_MEAL_INVALID_MACROS` | 400 | Custom meal macros must be non-negative numbers. | Makroskładniki własnego posiłku muszą być liczbami nieujemnymi. |
| `CUSTOM_MEAL_NOT_SWAPPABLE` | 400 | Custom meals can't be swapped or have ingredients substituted. | Własnego posiłku nie można zamienić na inny ani zamienić w nim składnika. |
| `CUSTOM_SPLIT_MISSING` | 400 | The custom diet needs a split of protein, fat and carbohydrate. Set one on the profile first. | Dieta własna wymaga podziału na białko, tłuszcz i węglowodany. Ustaw go najpierw w profilu. |
| `DAY_IN_THE_PAST` | 409 | This day is over: it stays as it was. | Ten dzień już minął: zostaje taki, jaki był. |
| `DAY_NOT_FOUND` | 404 | Day not found in this plan. | Nie znaleziono dnia w tym planie. |
| `DAY_PORTIONS_HELD` | 409 | Every portion of this day that could be adjusted is locked: unlock one of them first. | Wszystkie porcje tego dnia, które można dopasować, są zablokowane: najpierw odblokuj którąś z nich. |
| `DAY_SKIPPED` | 409 | This day is skipped: there is no meal on it to change. | Ten dzień jest pominięty: nie ma na nim posiłku do zmiany. |
| `DIARY_DAY_AHEAD` | 409 | The diary takes today and the year before it, not a day still to come. | Dziennik przyjmuje dzisiejszy dzień i dni z ostatniego roku, nie dzień, który dopiero nadejdzie. |
| `DIARY_DAY_FULL` | 409 | The diary holds no more entries for this day: remove some to add others. | Dziennik nie zmieści więcej wpisów na ten dzień: usuń któreś, aby dodać inne. |
| `DIARY_DAY_IN_PLAN` | 409 | A plan holds this day: it is set in the plan. | Ten dzień należy do planu: ustawia się go w planie. |
| `DIARY_DAY_TOO_OLD` | 409 | The diary takes new entries at most a year back. | Dziennik przyjmuje nowe wpisy najwyżej rok wstecz. |
| `DIARY_ENTRY_NOT_FOUND` | 404 | Diary entry not found. | Nie znaleziono wpisu w dzienniku. |
| `DIARY_MACROS_OVER_ENERGY` | 400 | The protein, fat and carbohydrate you gave hold more energy than the calories you gave. Check the figures. | Podane białko, tłuszcz i węglowodany mają więcej energii niż podane kalorie. Sprawdź wartości. |
| `DIARY_UNIT_NOT_CONVERTIBLE` | 400 | This ingredient can't be given in that unit. Choose one of the units offered for it. | Tego składnika nie można podać w tej jednostce. Wybierz jedną z jednostek, które są dla niego dostępne. |
| `DRAFT_INVALID` | 400 | The draft would break the rules for recipe text and quantities. Nothing was saved. | Szkic złamałby zasady dotyczące tekstu i ilości w przepisie. Nic nie zostało zapisane. |
| `DRAFT_NOT_APPROVED` | 409 | Draft must be approved in every locale before it can be promoted. | Szkic musi być zatwierdzony w każdym języku, zanim trafi do biblioteki. |
| `DRAFT_NOT_FOUND` | 404 | Draft not found. | Nie znaleziono szkicu. |
| `DRAFT_NOT_PROMOTABLE` | 400 | Only user-drafted (AI_USER) recipes can be promoted to curated. | Do biblioteki można przenieść tylko przepisy napisane dla użytkownika przez AI (AI_USER). |
| `DRAFT_NOT_SHIPPABLE` | 409 | This draft cannot go into the library as it is: | Ten szkic nie może w tej postaci trafić do biblioteki: |
| `DRAFT_REJECTED` | 409 | This draft was rejected. Only the administrator can reopen it. | Ten szkic został odrzucony. Ponownie otworzyć może go tylko administrator. |
| `DRAFT_REPLACED` | 409 | This ingredient has a newer proposal or a shipped name, so this draft stays as history. | Ten składnik ma nowszą propozycję albo wysłaną nazwę, więc ten szkic zostaje w historii. |
| `DRAFT_SHIPPED` | 409 | This draft has already shipped and can't be changed. | Ten szkic został już wysłany i nie można go zmieniać. |
| `DRAFT_STRUCTURAL_EDIT_FORBIDDEN` | 403 | User-drafted recipes accept translation edits only — promote first to restructure. | W przepisach użytkowników można zmieniać tylko tłumaczenia — żeby zmienić resztę, najpierw przenieś przepis do biblioteki. |
| `EMAIL_ALREADY_VERIFIED` | 400 | This email address is already verified. | Ten adres e-mail jest już potwierdzony. |
| `EMAIL_CHANGE_DAILY_LIMIT` | 429 | This account has asked for another address as many times as it may in a day. Try again later, at most a day from now. | Z tego konta poproszono już o zmianę adresu tyle razy, ile można w ciągu doby. Spróbuj ponownie później, najpóźniej za dobę. |
| `EMAIL_CHANGE_REQUIRES_SMTP` | 400 | Changing your email isn't available on this instance — the operator hasn't configured email. | Zmiana adresu e-mail nie jest dostępna na tej instancji — operator nie skonfigurował poczty. |
| `EMAIL_TAKEN` | 400, 409 | That email is already registered. | Ten adres e-mail jest już zarejestrowany. |
| `EMPTY_SET` | 400 | This favourite set has no slots — add at least one before applying. | Ten zestaw ulubionych jest pusty — dodaj do niego co najmniej jeden posiłek, zanim go zastosujesz. |
| `EMPTY_UPDATE` | 400 | Nothing to update. | Brak zmian do zapisania. |
| `EXPENDITURE_NOTHING_PROPOSED` | 409 | No correction of the target is proposed for this profile now. | Dla tego profilu nie ma teraz propozycji poprawki celu. |
| `FAVORITE_LIMIT_REACHED` | 409 | This profile already has as many marked recipes as it can hold. Remove a mark first. | Ten profil ma już tyle oznaczonych przepisów, ile może mieć. Najpierw usuń jedno oznaczenie. |
| `FAVORITE_NOT_FOUND` | 404 | That recipe is not marked for this profile. | Ten przepis nie jest oznaczony dla tego profilu. |
| `FAVORITE_SET_ALLERGEN_CONFLICT` | 400 | This favourite set contains a recipe with an allergen this profile avoids — it can't be applied. | Ten zestaw ulubionych zawiera przepis z alergenem, którego ten profil unika — nie można go zastosować. |
| `FAVORITE_SET_LIMIT_REACHED` | 409 | This profile already has as many favorite sets as it can hold. Delete one first. | Ten profil ma już tyle zestawów ulubionych, ile może mieć. Najpierw usuń jeden z nich. |
| `FAVORITE_SET_NOT_ELIGIBLE` | 400 | This set holds a recipe that can't go into this plan: it doesn't fit the diet or the meal, uses an ingredient the profile skips, or is marked to avoid. | Ten zestaw zawiera przepis, którego nie można dodać do tego planu: nie pasuje do diety lub posiłku, zawiera pomijany składnik albo jest oznaczony do unikania. |
| `FORBIDDEN` | 403 | You don't have access to that. | Brak dostępu. |
| `FROZEN_KEEPS_ITS_DAY` | 409 | A package in the freezer keeps its own best-before day. | Paczka w zamrażarce ma własną datę ważności. |
| `FROZEN_REST_GONE` | 409 | The plan no longer freezes this rest, or eats all of it itself. The plan has been reloaded. | Plan nie zamraża już tej resztki albo zjada ją całą sam. Plan został odświeżony. |
| `HOUSEHOLD_LIST_NOT_FOUND` | 404 | Household shopping list not found. | Nie znaleziono listy zakupów dla domu. |
| `HOUSEHOLD_PROFILE_TWICE` | 400 | A household list takes one plan of each profile. | Lista dla domu bierze jeden plan z każdego profilu. |
| `IDEMPOTENCY_KEY_REUSED` | 422 | This change was sent under the key of another one, so it was not saved. Try again. | Tę zmianę wysłano pod kluczem innej, więc jej nie zapisano. Spróbuj ponownie. |
| `IMPORT_IN_PROGRESS` | 409 | A USDA import is already in progress. | Import USDA już trwa. |
| `IMPORT_NOT_JSON` | 400 | This is not a JSON document of recipes. | To nie jest dokument JSON z przepisami. |
| `INGREDIENT_NOT_FOUND` | 404 | Ingredient not found. | Nie znaleziono składnika. |
| `INGREDIENT_NOT_IN_RECIPE` | 404 | This ingredient is not part of the recipe. | Ten składnik nie należy do przepisu. |
| `INGREDIENT_NOT_RETIRED` | 409 | Only a retired ingredient can be replaced, and this one is not retired any more. | Zastąpić można tylko wycofany składnik, a ten nie jest już wycofany. |
| `INSTANCE_DATA_NEWER` | 409 | These files were written by a newer version of the application. Update the application before restoring them. | Te pliki zapisała nowsza wersja aplikacji. Zaktualizuj aplikację, zanim je przywrócisz. |
| `INTERNAL_ERROR` | 500 | An unexpected server error occurred. | Nieoczekiwany błąd serwera. |
| `INVALID_ACCESS_TOKEN` | 401 | Your session is invalid. Please sign in again. | Sesja jest nieprawidłowa. Zaloguj się ponownie. |
| `INVALID_ADMIN_SESSION` | 401 | The admin session has ended. Sign in again. | Sesja administratora wygasła. Zaloguj się ponownie. |
| `INVALID_BROWSER_CODE` | 401 | This sign-in from the app has already been used or has run out. Open the page from the app again, or sign in here. | To logowanie z aplikacji zostało już użyte albo minęła jego minuta. Otwórz stronę z aplikacji jeszcze raz albo zaloguj się tutaj. |
| `INVALID_CREDENTIALS` | 401 | Email or password is incorrect. | Nieprawidłowy e-mail lub hasło. |
| `INVALID_EMAIL_CHANGE_TOKEN` | 400 | This email-change link is invalid or has expired. | Ten link zmiany adresu e-mail jest nieprawidłowy lub wygasł. |
| `INVALID_LOCKED_SLOT` | 400 | A locked meal doesn't fit the meals chosen for that day. | Przypięty posiłek nie pasuje do posiłków wybranych na ten dzień. |
| `INVALID_PASSWORD` | 401 | Current password is incorrect. | Aktualne hasło jest nieprawidłowe. |
| `INVALID_REFRESH` | 401 | Your session expired. Please sign in again. | Sesja wygasła. Zaloguj się ponownie. |
| `INVALID_RESET_TOKEN` | 400 | This reset link is invalid or has expired. | Ten link do resetu jest nieprawidłowy lub wygasł. |
| `INVALID_REVIEWER_PASSWORD` | 401 | Wrong reviewer password. | Nieprawidłowe hasło recenzenta. |
| `INVALID_REVIEWER_SESSION` | 401 | Your reviewer session expired. Please sign in again. | Sesja recenzenta wygasła. Zaloguj się ponownie. |
| `INVALID_SECOND_FACTOR_CODE` | 401 | That code is not right. Codes change every half a minute, and each works once. | Ten kod jest nieprawidłowy. Kody zmieniają się co pół minuty, a każdy działa tylko raz. |
| `INVALID_SIGN_IN_CHALLENGE` | 401 | This sign-in took too long. Sign in with your password again. | Logowanie trwało zbyt długo. Zaloguj się ponownie hasłem. |
| `INVALID_SUBSTITUTION` | 400 | This substitution isn't valid. | Ta zamiana jest nieprawidłowa. |
| `INVALID_VERIFICATION_TOKEN` | 400 | This confirmation link is invalid or has expired. | Ten link potwierdzający jest nieprawidłowy lub wygasł. |
| `INVENTORY_ITEM_NOT_FOUND` | 404 | Inventory item not found. | Nie znaleziono pozycji w spiżarni. |
| `ITEM_NOT_FOUND` | 404 | Shopping list item not found. | Nie znaleziono pozycji listy zakupów. |
| `LEFTOVER_CARRIED` | 409 | What was left of this meal is carried over already. | Resztka tego posiłku jest już przeniesiona. |
| `LEFTOVER_DAY` | 409 | Only a meal of today or yesterday gives a leftover. | Resztkę przeniesiesz z dzisiejszego albo wczorajszego posiłku. |
| `LEFTOVER_DAY_SKIPPED` | 409 | The next day is skipped: it has no meal for the leftover. | Następny dzień jest pominięty: nie ma w nim posiłku dla resztki. |
| `LEFTOVER_NO_DAY` | 409 | No plan of this person holds the next day. | Następnego dnia nie ma w żadnym planie tej osoby. |
| `LEFTOVER_NO_PLACE` | 409 | The next day has no meal at that time a leftover can take the place of: it is eaten or a leftover itself. | Następny dzień nie ma o tej porze posiłku, który resztka może zastąpić: jest zjedzony albo sam jest resztką. |
| `LEFTOVER_OWN_MEAL` | 400 | Only a dish made from a recipe gives a leftover. | Resztkę przeniesiesz tylko z dania z przepisu. |
| `LIBRARY_RECIPE_FROM_DATA` | 409 | This recipe comes from the catalogue's data, which every update writes again. It is changed in the data. | Ten przepis pochodzi z danych katalogu, które każda aktualizacja zapisuje od nowa. Zmienia się go w danych. |
| `LIBRARY_RECIPE_INVALID` | 400 | The recipe would break the rules for recipe text and quantities. Nothing was saved. | Przepis złamałby zasady dotyczące tekstu i ilości w przepisie. Nic nie zostało zapisane. |
| `LIBRARY_RECIPE_NOT_FOUND` | 404 | This instance has no recipe of its own with this id. | Ta instancja nie ma własnego przepisu o tym identyfikatorze. |
| `LIBRARY_RECIPE_REFUSED` | 409 | The recipe cannot stay in the library in this shape: | Przepis nie może w tej postaci zostać w bibliotece: |
| `LIST_NOT_FOUND` | 404 | Shopping list not found. | Nie znaleziono listy zakupów. |
| `LOCALE_NOT_IN_DRAFT` | 400 | This draft wasn't generated for that locale. | Ten szkic nie został przygotowany w wybranym języku. |
| `LOCKED_RECIPE_INELIGIBLE` | 400 | A locked recipe can't go into this plan: it is unavailable, or the profile's diet, allergens, skipped ingredients or avoided recipes rule it out. | Przypiętego przepisu nie można dodać do tego planu: jest niedostępny albo wyklucza go dieta, alergeny, pomijane składniki lub oznaczenie do unikania. |
| `MEAL_EATEN` | 409 | This meal is marked as eaten and can't be changed. Unmark it first. | Ten posiłek jest oznaczony jako zjedzony i nie można go zmienić. Najpierw cofnij oznaczenie. |
| `MEAL_IS_LEFTOVER` | 409 | This is a leftover, already cooked: it can't be changed or carried on. You can undo the move or remove it from the day. | To resztka, już ugotowana: nie zmienisz jej ani nie przeniesiesz dalej. Możesz cofnąć przeniesienie albo usunąć ją z dnia. |
| `MEAL_NOT_EATEN_YET` | 409 | A meal of a day still to come cannot be marked as eaten. | Posiłku z dnia, który dopiero nadejdzie, nie można oznaczyć jako zjedzonego. |
| `MEAL_NOT_FOUND` | 404 | Meal not found in this plan. | Nie znaleziono posiłku w tym planie. |
| `MEAL_NOT_REBALANCEABLE` | 400 | Custom and eaten meals are never rebalanced. | Własne i zjedzone posiłki nie są przeliczane. |
| `METHOD_NOT_ALLOWED` | 405 | That action is not available here. | Ta operacja nie jest tutaj dostępna. |
| `MODEL_PICK_INVALID` | 400 | This suggestion is no longer good for what it was made for. Ask for another. | Ta propozycja nie pasuje już do tego, dla czego powstała. Poproś o nową. |
| `NAMER_IN_PROGRESS` | 409 | An ingredient-namer run is already in progress. | Generowanie nazw składników już trwa. |
| `NOTHING_TO_REGENERATE` | 409 | Every one of those days is before today or skipped. Days in the past are made again only when you say so, and skipped days stay as they are. | Wszystkie te dni już minęły albo są pominięte. Minione dni są układane ponownie tylko wtedy, gdy o to poprosisz, a pominięte zostają bez zmian. |
| `NOTHING_TO_UNDO` | 409 | There is no swap of this plan to take back. | Nie ma już zamiany, którą można cofnąć. |
| `NOTIFICATION_NOT_FOUND` | 404 | Notification not found. | Nie znaleziono powiadomienia. |
| `NOT_A_LEFTOVER` | 409 | This meal is not a leftover. | Ten posiłek nie jest resztką. |
| `NOT_FOUND` | 404 | That does not exist. | Nie znaleziono. |
| `NO_ALTERNATIVE` | 404 | No alternative recipe found. | Nie znaleziono alternatywnego przepisu. |
| `NO_APPROVED_DRAFTS` | 409 | There are no approved drafts to ship. | Brak zatwierdzonych szkiców do wysłania. |
| `NO_ELIGIBLE_INGREDIENTS` | 400 | No ingredients match your diet and allergen settings. | Żadne składniki nie pasują do diety i alergenów profilu. |
| `NO_ELIGIBLE_RECIPE` | 400 | No recipe matches the current constraints. | Żaden przepis nie spełnia obecnych ograniczeń. |
| `NO_FAVORITE_INGREDIENTS` | 400 | Add favourite ingredients on the profile before swapping by them. | Najpierw dodaj w profilu ulubione składniki — dopiero wtedy da się dobrać zamianę według nich. |
| `NO_FAVORITE_INGREDIENT_MATCH` | 404 | No recipe matches your favourite ingredients. | Żaden przepis nie pasuje do Twoich ulubionych składników. |
| `NO_REVIEWER_SESSION` | 401 | Sign in to continue reviewing. | Zaloguj się, aby kontynuować recenzowanie. |
| `NO_VALID_DRAFTS` | 409 | None of the approved drafts can ship as they are. | Żaden z zatwierdzonych szkiców nie może zostać wysłany w obecnej postaci. |
| `OFFER_INVALID` | 400 | This offer is no longer good for what it was made for. Ask for another. | Ta propozycja nie pasuje już do tego, dla czego powstała. Poproś o nową. |
| `OFF_DIET_FAVORITE_NOT_ALLOWED` | 400 | That favourite can't go into this slot: it doesn't fit the meal or the diet, or the profile's allergens, skipped ingredients or avoid mark rule it out. | Tego ulubionego przepisu nie można tu wstawić: nie pasuje do posiłku lub diety albo wykluczają go alergeny, pomijane składniki lub oznaczenie do unikania. |
| `OLLAMA_ADDRESS_NOT_AN_ORIGIN` | 400 | Give only the Ollama server's address, such as http://192.168.1.10:11434, without a path, a query or a user name. | Podaj sam adres serwera Ollama, np. http://192.168.1.10:11434, bez ścieżki, zapytania ani nazwy użytkownika. |
| `OLLAMA_HOST_NOT_ALLOWED` | 400 | That Ollama address isn't allowed on this instance. Ask the operator to add it to OLLAMA_ALLOWED_HOSTS. | Ten adres Ollama nie jest dozwolony na tej instancji. Poproś operatora o dodanie go do OLLAMA_ALLOWED_HOSTS. |
| `OLLAMA_USER_DISABLED` | 400 | Bring-your-own Ollama is turned off on this instance. | Własny serwer Ollama jest wyłączony na tej instancji. |
| `ORIGIN_NOT_ALLOWED` | 403 | This request has to come from the application itself. Reload the page and try again. | To żądanie musi pochodzić z samej aplikacji. Odśwież stronę i spróbuj ponownie. |
| `OUT_OF_COMPLEXITY_BAND` | 400 | Recipe is outside every complexity band — adjust ingredients, steps, or time. | Przepis nie mieści się w żadnym przedziale złożoności — zmień składniki, kroki lub czas. |
| `OVERRIDE_DATE_OUT_OF_RANGE` | 400 | An advanced day option falls outside the plan's date range. | Ustawienie dnia wykracza poza zakres dat planu. |
| `OWN_PRODUCT_CORRECTION` | 409 | A correction of a product of the base stays yours and does not go to the instance's base. For everybody to have it, correct the product at Open Food Facts. | Poprawka produktu z bazy zostaje Twoja i nie trafia do bazy instancji. Żeby poprawka trafiła do wszystkich, popraw produkt w Open Food Facts. |
| `OWN_PRODUCT_DAILY_LIMIT` | 429 | You can write or change at most 50 products in 24 hours. | W ciągu doby możesz dodać lub zmienić najwyżej 50 produktów. |
| `OWN_PRODUCT_LIMIT` | 409 | An account holds at most 500 products of its own. | Konto może mieć najwyżej 500 własnych produktów. |
| `OWN_PRODUCT_NOT_FOUND` | 404 | This product is no longer there. | Nie ma już tego produktu. |
| `OWN_PRODUCT_NOT_SENDABLE` | 409 | A product goes to the base with its code, calories, protein, fat and carbohydrates. | Do bazy trafia produkt z kodem, kaloriami, białkiem, tłuszczem i węglowodanami. |
| `OWN_PRODUCT_SEND_LIMIT` | 429 | You can send at most 10 products to the base in 24 hours. | W ciągu doby możesz wysłać do bazy najwyżej 10 produktów. |
| `OWN_RECIPE_DAILY_LIMIT` | 429 | You have saved as many recipes of your own today as you may. Try again tomorrow. | Na dziś wyczerpano limit zapisów własnych przepisów. Spróbuj ponownie jutro. |
| `PACK_LEFT_GONE` | 409 | The plan no longer leaves enough of this pack to put into the pantry. The plan has been reloaded. | Plan nie zostawia już z tego opakowania tyle, żeby dodać to do spiżarni. Plan został odświeżony. |
| `PACK_NOT_OPENED_YET` | 409 | The plan opens this pack on a later day: what it leaves can go into the pantry from that day. | Plan otworzy to opakowanie później: to, co z niego zostanie, dodasz do spiżarni od tego dnia. |
| `PANTRY_FULL` | 409 | The pantry already holds as many items as it can. Remove one first. | Spiżarnia ma już tyle pozycji, ile może pomieścić. Najpierw usuń jedną z nich. |
| `PAYLOAD_TOO_LARGE` | 413 | The request is too large. | Żądanie jest zbyt duże. |
| `PERSONAL_RECIPE_LIMIT` | 403 | You have as many recipes of your own as an account can hold. Delete some you no longer use. | Masz już tyle własnych przepisów, ile mieści jedno konto. Usuń te, których już nie używasz. |
| `PLAN_CHANGED` | 409 | The plan changed in the meantime. It has been reloaded; try again. | Plan zmienił się w międzyczasie. Został odświeżony — spróbuj ponownie. |
| `PLAN_DAY_FULL` | 409 | This day of the plan already holds as many meals as it can. Remove a meal first. | Ten dzień planu ma już tyle posiłków, ile może mieć. Najpierw usuń któryś z nich. |
| `PLAN_DIARY_FULL` | 409 | The diary of one of this plan's days is full and has no room for what was eaten from it. Remove an entry of that day first. | Dziennik jednego z dni tego planu jest pełny i nie zmieści tego, co z niego zjedzono. Usuń najpierw któryś wpis z tego dnia. |
| `PLAN_LIMIT_REACHED` | 409 | This profile already has as many meal plans as it can hold. Delete an old plan first. | Ten profil ma już tyle planów, ile może mieć. Najpierw usuń któryś ze starych planów. |
| `PLAN_NEEDS_RELAXATION` | 422 | The plan cannot be filled inside its limits. Let the limits that stand in the way give way, or change what the plan is asked for. | Planu nie da się ułożyć w jego limitach. Pozwól przekroczyć limity, które stoją na przeszkodzie, albo zmień to, o co prosisz w planie. |
| `PLAN_NOT_FOUND` | 404 | Meal plan not found. | Nie znaleziono planu posiłków. |
| `PLAN_TARGET_TYPED` | 409 | This plan keeps the target typed when it was made: the profile's target does not change it. | Ten plan ma cel wpisany przy jego tworzeniu: cel profilu go nie zmienia. |
| `PORTIONS_TOO_MANY` | 400 | There is not enough of it for that many portions. Split it into fewer. | Tego jest za mało na tyle porcji. Podziel na mniej porcji. |
| `POT_NOTHING_LEFT` | 409 | Nothing of the pot is left for the next day: this meal takes all of it, or the rest went there already. | W garnku nie zostaje nic na następny dzień: ten posiłek bierze całość albo reszta już tam poszła. |
| `PRODUCTS_NOT_OFFERED` | 404 | This instance offers no products. | Ta instancja nie oferuje produktów. |
| `PRODUCT_CHANGED` | 409 | This product changed after it was opened. Open it again. | Ten produkt zmienił się po otwarciu. Otwórz go ponownie. |
| `PRODUCT_CODE_HELD` | 409 | A product of yours has this code already. | Masz już własny produkt o tym kodzie. |
| `PRODUCT_CODE_KNOWN` | 409 | The base has a product of this code. | Baza ma już produkt o tym kodzie. |
| `PRODUCT_IMPORT_NO_COUNTRIES` | 409 | The settings name no country: set OPEN_FOOD_FACTS_COUNTRIES and restart the instance. | Ustawienia nie wymieniają żadnego kraju: ustaw OPEN_FOOD_FACTS_COUNTRIES i uruchom instancję ponownie. |
| `PRODUCT_IMPORT_RUNNING` | 409 | An import is running. | Import właśnie trwa. |
| `PRODUCT_IMPORT_TOO_SOON` | 409 | The last import of these countries began less than 24 hours ago. | Ostatni import tych krajów zaczął się mniej niż 24 godziny temu. |
| `PRODUCT_LOOKUPS_BUSY` | 429 | Too many new codes at once: try again in a minute. | Za dużo nowych kodów naraz: spróbuj za minutę. |
| `PRODUCT_LOOKUPS_USED_UP` | 429 | That is all the new codes an account can check in 24 hours. Products this instance knows still work. | Konto może sprawdzić tyle nowych kodów w ciągu doby. Produkty, które ta instancja już zna, działają dalej. |
| `PRODUCT_NOT_FOUND` | 404 | No product with this code is known. | Nie znamy produktu o tym kodzie. |
| `PRODUCT_NOT_WAITING` | 409 | This product is no longer waiting for review. | Ten produkt nie czeka już na sprawdzenie. |
| `PRODUCT_SOURCE_UNAVAILABLE` | 503 | Open Food Facts is not answering just now: try later, or write it as a meal of your own. | Open Food Facts teraz nie odpowiada: spróbuj później albo wpisz własny posiłek. |
| `PRODUCT_WITHOUT_FIGURES` | 409 | The label of this product gives no energy: write it as a meal of your own. | Etykieta tego produktu nie podaje energii: wpisz go jako własny posiłek. |
| `PROFILE_LIMIT_REACHED` | 409 | You've reached the maximum number of profiles. | Osiągnięto maksymalną liczbę profili. |
| `PROFILE_NOT_FOUND` | 404 | Profile not found. | Nie znaleziono profilu. |
| `QUANTITY_TOO_LARGE` | 400 | That quantity is larger than a kitchen holds. Check the number. | Ta ilość jest większa, niż mieści kuchnia. Sprawdź liczbę. |
| `RANGE_OUTSIDE_PLAN` | 400 | Those days are not days of this plan, or the first is after the last. | Te dni nie należą do tego planu albo pierwszy jest późniejszy niż ostatni. |
| `RATE_LIMITED` | 429 | Too many requests. Try again in a moment. | Zbyt wiele żądań. Spróbuj ponownie za chwilę. |
| `RECIPE_ALREADY_YOURS` | 409 | You already have a recipe with these ingredients, in these amounts, for these meals. | Masz już przepis z tymi składnikami w tych samych ilościach, na te same posiłki. |
| `RECIPE_GEN_IN_PROGRESS` | 409 | A recipe-generator run is already in progress. | Generowanie przepisów już trwa. |
| `RECIPE_INVALID` | 400 | The recipe would break the rules for recipe text and quantities. Nothing was saved. | Przepis złamałby zasady dotyczące tekstu i ilości. Nic nie zostało zapisane. |
| `RECIPE_NOT_ELIGIBLE` | 400 | That recipe can't go into this plan. | Tego przepisu nie można dodać do tego planu. |
| `RECIPE_NOT_FOUND` | 404 | Recipe not found. | Nie znaleziono przepisu. |
| `RECIPE_NOT_SUBMITTABLE` | 409 | This recipe uses an ingredient outside the catalogue, so it can't be suggested for the library. | Ten przepis zawiera składnik spoza katalogu, więc nie można go zgłosić do biblioteki. |
| `RECIPE_SUBMISSIONS_WAITING` | 403 | As many of your recipes as may wait at a time are waiting for the curators already. You can suggest another once they have decided on one of them. | Na kuratorów czeka już tyle Twoich przepisów, ile może czekać naraz. Kolejny zgłosisz, gdy rozstrzygną któryś z nich. |
| `RECIPE_SUBMIT_EMAIL_UNCONFIRMED` | 403 | Recipes are suggested for the library from an account whose e-mail address is confirmed. Confirm yours, then suggest the recipe again. | Przepisy do biblioteki zgłasza się z konta z potwierdzonym adresem e-mail. Potwierdź swój adres i zgłoś przepis jeszcze raz. |
| `RECIPE_SWAP_NOT_SUBMITTABLE` | 409 | A recipe made by swapping an ingredient stays yours alone and cannot be submitted to the library. | Przepis z wymiany składnika zostaje tylko Twój i nie można go zgłosić do biblioteki. |
| `RECIPE_WORDS_ONLY_OF_A_SWAP` | 409 | Only the text of a recipe made by swapping an ingredient can be corrected in place. Any other recipe is edited as a new version. | Sam tekst można poprawić na miejscu tylko w przepisie z wymiany składnika. Każdy inny przepis zmienisz jako nową wersję. |
| `REFERENCE_CONFLICT` | 409 | The request refers to something that does not exist or is still in use. | Żądanie odwołuje się do czegoś, co nie istnieje albo jest nadal używane. |
| `REPLACEMENT_NOT_IN_CATALOGUE` | 422 | Choose another ingredient of the catalogue to replace it with. | Wybierz inny składnik z katalogu, którym go zastąpić. |
| `REST_NOT_FROZEN_YET` | 409 | The plan freezes this rest on a later day: it can go into the pantry from that day. | Plan zamrozi tę resztę później: do spiżarni dodasz ją od tego dnia. |
| `REVIEWER_DISABLED` | 401, 403 | Reviewer interface is disabled. | Panel recenzenta jest wyłączony. |
| `SAME_INGREDIENT` | 400 | An ingredient cannot take its own place. Choose another one. | Składnik nie może zastąpić samego siebie. Wybierz inny. |
| `SCALE_OUT_OF_RANGE` | 400 | That would leave a meal with less than half a serving or more than three. | Posiłek miałby wtedy mniej niż pół porcji albo więcej niż trzy. |
| `SECOND_FACTOR_ALREADY_ON` | 409 | Two-step sign-in is switched on already. Switch it off before you set it up again. | Logowanie dwuetapowe jest już włączone. Wyłącz je, zanim skonfigurujesz je ponownie. |
| `SECOND_FACTOR_CODE_REQUIRED` | 401 | This account has two-step sign-in on: enter the code from your authenticator app, or a recovery code, as well. | To konto ma włączone logowanie dwuetapowe: podaj też kod z aplikacji uwierzytelniającej albo kod zapasowy. |
| `SECOND_FACTOR_NOT_FOUND` | 404 | No account with that address uses two-step sign-in. | Żadne konto z tym adresem nie używa logowania dwuetapowego. |
| `SECOND_FACTOR_NOT_ON` | 409 | Two-step sign-in is not switched on. | Logowanie dwuetapowe nie jest włączone. |
| `SECOND_FACTOR_SETUP_EXPIRED` | 400 | This set-up has run out. Begin again. | Ta konfiguracja wygasła. Zacznij od nowa. |
| `SERVER_BUSY` | 503 | The server is busy right now. Try again in a moment. | Serwer jest teraz zajęty. Spróbuj ponownie za chwilę. |
| `SESSION_JUST_REFRESHED` | 409 | Your session was refreshed in another tab a moment ago. Try again. | Sesja została przed chwilą odświeżona w innej karcie. Spróbuj ponownie. |
| `SESSION_NOT_FOUND` | 404 | That session is no longer open. | Ta sesja nie jest już otwarta. |
| `SET_NOT_FOUND` | 404 | Favourite set not found. | Nie znaleziono zestawu ulubionych. |
| `SHIP_NO_APPROVED` | 409 | No approved drafts to ship. | Brak zatwierdzonych szkiców do wysłania. |
| `SHOPPING_LIST_LIMIT` | 409 | This plan already has as many shopping lists as it can hold. Delete one first. | Ten plan ma już tyle list zakupów, ile może mieć. Najpierw usuń jedną z nich. |
| `SHOPPING_RANGE_OUTSIDE_PLAN` | 400 | Those dates are not within the plan. Pick dates the plan covers. | Te daty nie mieszczą się w planie. Wybierz daty, które plan obejmuje. |
| `SUBSTITUTION_MOVES_NUTRITION` | 422 | This substitution changes what a serving holds by more than a tenth. Confirm that you want it all the same. | Ta zamiana zmienia wartości porcji o więcej niż jedną dziesiątą. Potwierdź, że mimo to chcesz ją wykonać. |
| `THAWED_NOT_FROZEN_AGAIN` | 409 | Food taken out of the freezer is eaten, never frozen again. | Rozmrożonego jedzenia nie zamraża się ponownie: trzeba je zjeść. |
| `THAW_ANSWER_KEPT` | 409 | On the day itself what was taken out of the freezer stays taken out. | W dniu posiłku to, co wyjęto z zamrażarki, zostaje wyjęte. |
| `THAW_DAY_GONE` | 409 | That day is over: what it took out of the freezer can no longer be answered. | Ten dzień minął: nie można już odpowiedzieć, co wyjęto z zamrażarki. |
| `TOO_MANY_ATTEMPTS` | 429 | Too many failed sign-ins. Wait a moment before you try again. | Zbyt wiele nieudanych prób logowania. Odczekaj chwilę, zanim spróbujesz ponownie. |
| `TOO_MANY_PASSWORD_CHECKS` | 429 | Too many wrong passwords. Wait a moment before you try again. | Zbyt wiele błędnych haseł. Odczekaj chwilę, zanim spróbujesz ponownie. |
| `TOO_MANY_SIGN_UPS` | 429 | This address has tried to open as many accounts as it may in a day. Try again later, at most a day from now. | Z tego adresu próbowano już założyć tyle kont, ile można w ciągu doby. Spróbuj ponownie później, najpóźniej za dobę. |
| `TRANSLATIONS_IN_PROGRESS` | 409 | A run that fills a missing language is already in progress. | Uzupełnianie brakującego języka już trwa. |
| `TURNSTILE_FAILED` | 400 | Anti-abuse check failed. Please try again. | Weryfikacja chroniąca przed nadużyciami nie powiodła się. Spróbuj ponownie. |
| `UNAUTHORIZED` | 401 | Sign in to continue. | Zaloguj się, aby kontynuować. |
| `UNITS_STAND_IN_THE_WAY` | 409 | That ingredient cannot be measured in a unit an amount of the retired one is given in, not even in grams. Choose another. | Tego składnika nie da się odmierzyć w jednostce, w której podano ilość wycofanego, nawet w gramach. Wybierz inny. |
| `UNIT_CONVERSION_FAILED` | 400 | Could not convert the recipe's quantities — missing density or grams-per-piece. | Nie udało się przeliczyć jednostek — brak gęstości lub gramów na sztukę. |
| `UNIT_NOT_CONVERTIBLE` | 400 | This ingredient can't be kept in that unit. Use the unit it is weighed or measured in. | Tego składnika nie można trzymać w tej jednostce. Użyj jednostki, w której się go waży lub mierzy. |
| `UNKNOWN_SLUG` | 400 | Ingredient slug not found in the curated catalogue. | Składnik nie istnieje w katalogu — podaj inny slug. |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The server does not accept that format. | Serwer nie obsługuje tego formatu. |
| `UPDATE_IN_PROGRESS` | 409 | A database update is already in progress. | Aktualizacja bazy już trwa. |
| `USER_NOT_FOUND` | 404 | Account not found. | Nie znaleziono konta. |
| `VALIDATION_FAILED` | 400 | Some fields need attention. | Niektóre pola wymagają poprawy. |
| `VERIFICATION_DAILY_LIMIT` | 429 | As many verification mails as may go out in a day have gone to this address. Look for them, or ask again later, at most a day from now. | Na ten adres wysłano już tyle wiadomości z linkiem potwierdzającym, ile można w ciągu doby. Sprawdź skrzynkę albo poproś ponownie później, najpóźniej za dobę. |
| `VERIFICATION_SENT_RECENTLY` | 429 | A verification mail was sent a moment ago. Look for it, or ask again in a few minutes: each new mail waits a little longer than the one before. | Wiadomość z linkiem potwierdzającym została wysłana przed chwilą. Sprawdź skrzynkę albo poproś ponownie za kilka minut: na każdą kolejną wiadomość czeka się trochę dłużej. |
| `WATER_DAY_FULL` | 409 | This day holds no more entries of water. | Ten dzień nie zmieści więcej wpisów wody. |
| `WATER_ENTRY_NOT_FOUND` | 404 | That water entry is not there any more. | Tego wpisu wody już nie ma. |
| `WEIGHT_DAY_FULL` | 409 | The weight log holds no more entries for this day: remove the last entry to log another. | Dziennik wagi nie zmieści więcej wpisów na ten dzień: usuń ostatni wpis, aby zapisać nowy. |
| `WEIGHT_ENTRY_NOT_FOUND` | 404 | Weight entry not found. | Nie znaleziono wpisu wagi. |
| `WEIGHT_TOO_OLD` | 409 | The weight log takes new entries at most a year back. | Dziennik wagi przyjmuje nowe wpisy najwyżej rok wstecz. |
| `WRITE_CONFLICT` | 409 | The data changed while the request was running. Try again. | Dane zmieniły się w trakcie operacji. Spróbuj ponownie. |
